'use strict'

const pino = require('pino')
const format = require('quick-format-unescaped')

const { scrub, scrubSecrets } = require('./mask')
const { sanitize, serializeErr, UNSERIALIZABLE } = require('./sanitize')

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']
const UNMASKED = Symbol('vitgarden.logger.unmasked')

function resolveLevel(value) {
  const level = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return LEVELS.includes(level) ? level : 'info'
}

// Error первым аргументом и { err } без сообщения pino превращает в msg = err.message уже
// после хуков — подставляем сообщение сами, чтобы оно прошло маскировку.
function prepareArgs(args, redactKeys) {
  let [first, ...rest] = args
  if (first instanceof Error) {
    if (rest.length === 0) rest = [first.message]
    first = { err: first }
  } else if (
    first !== null &&
    typeof first === 'object' &&
    rest.length === 0 &&
    first.msg === undefined &&
    first.err &&
    typeof first.err.message === 'string'
  ) {
    rest = [first.err.message]
  }
  const unmasked = first !== null && typeof first === 'object' && first[UNMASKED] === true
  const text = unmasked ? scrubSecrets : scrub
  // %j и %o получают копию, замаскированную по ключам, как поля; %s — то, что дал бы сам
  // объект, и это уходит под маскировку вместе со всем msg.
  const substitute = (arg) => {
    if (arg === null || typeof arg !== 'object') return arg
    // Обёртка — чтобы бросающий объект целиком стал пометкой, как в поле записи. Пустой
    // ключ не совпадёт ни с одним правилом маскировки по ключу.
    const copy = sanitize({ '': arg }, { redactKeys, unmasked })['']
    if (copy === UNSERIALIZABLE) return copy
    if (copy !== null && typeof copy === 'object') {
      Object.defineProperty(copy, 'toString', { value: () => stringOf(arg) })
    }
    return copy
  }
  // pino подставляет аргументы в msg после хуков, мимо formatters.log. Собираем msg сами и
  // маскируем целиком: иначе мимо прошли бы число через %d и значение сразу после token=.
  const message = (msg, params) => text(params.length === 0 ? msg : format(msg, params.map(substitute), { stringify }))
  if (typeof first === 'string') return [message(first, rest)]
  if (rest.length === 0) return [first]
  const [msg, ...params] = rest
  if (typeof msg !== 'string') return [first, msg, ...params.map(substitute)]
  return [first, message(msg, params)]
}

function stringOf(value) {
  try {
    return String(value)
  } catch {
    return UNSERIALIZABLE
  }
}

function stringify(value) {
  try {
    return JSON.stringify(value, (key, item) => (typeof item === 'bigint' ? item.toString() : item))
  } catch {
    return '"[Circular]"'
  }
}

function pinoOptions(options = {}) {
  const { context, redactKeys } = options
  return {
    level: resolveLevel(process.env.LOG_LEVEL),
    base: context ? { context } : undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
    messageKey: 'msg',
    errorKey: 'err',
    // formatters.log уже привёл err к виду { type, message, … } с учётом unmasked;
    // сериализатор ловит только то, что пришло мимо него.
    serializers: { err: serializeErrOnce },
    formatters: {
      level: (label) => ({ level: label }),
      log: (obj) => markSerialized(sanitize(obj, { redactKeys, unmasked: obj[UNMASKED] === true })),
    },
    hooks: {
      logMethod(args, method) {
        return method.apply(this, prepareArgs(args, redactKeys))
      },
    },
  }
}

const SERIALIZED = Symbol('vitgarden.logger.serialized')

function markSerialized(obj) {
  if (obj && obj.err && typeof obj.err === 'object') {
    Object.defineProperty(obj.err, SERIALIZED, { value: true })
  }
  return obj
}

const isSerialized = (err) => err !== null && typeof err === 'object' && err[SERIALIZED] === true

function serializeErrOnce(err) {
  return isSerialized(err) ? err : serializeErr(err)
}

function createLogger(options = {}) {
  const destination = options.destination || pino.destination({ dest: 1, sync: true })
  const logger = pino(pinoOptions(options), destination)
  guardInternals(logger, options.redactKeys)
  return maskBindings(logger, options.redactKeys)
}

// Привязки и сериализаторы pino хранит в символах инстанса и пишет как есть: привязки
// child() и setBindings() минуют formatters, а serializers выполняются после
// formatters.log и могут вернуть что угодно. Аксессоры на корне наследуют все потомки,
// поэтому маскировку не обходят ни вызов через прототип, ни serializers из опций child().
function guardInternals(logger, redactKeys) {
  const { chindingsSym, serializersSym, msgPrefixSym, formattersSym } = pino.symbols
  // formatters.log из опций child() заменил бы маскировку полей — оставляем корневой.
  const { log } = logger[formattersSym]
  guard(logger, formattersSym, (formatters) => (formatters.log === log ? formatters : { ...formatters, log }))
  guard(logger, chindingsSym, (chindings) => maskChindings(chindings, redactKeys))
  guard(logger, serializersSym, (serializers) => maskSerializers(serializers, redactKeys))
  guard(logger, msgPrefixSym, (prefix) => (typeof prefix === 'string' ? scrub(prefix) : prefix))
}

function guard(logger, symbol, mask) {
  const store = Symbol(symbol.description)
  const initial = logger[symbol]
  delete logger[symbol]
  Object.defineProperty(logger, symbol, {
    configurable: true,
    get() {
      return this[store]
    },
    set(value) {
      Object.defineProperty(this, store, { value: mask(value), writable: true, configurable: true })
    },
  })
  logger[symbol] = initial
}

// Готовые привязки — фрагмент JSON вида ,"ключ":значение,…
function maskChindings(chindings, redactKeys) {
  if (typeof chindings !== 'string' || chindings === '') return chindings
  let bindings
  try {
    bindings = JSON.parse(`{${chindings.slice(1)}}`)
  } catch {
    return `,"bindings":"${UNSERIALIZABLE}"`
  }
  const json = JSON.stringify(sanitize(bindings, { redactKeys }))
  return json === '{}' ? '' : `,${json.slice(1, -1)}`
}

const maskedSerializers = new WeakSet()
const serializerViews = new WeakSet()

// pino дописывает serializers из опций child() в объект уже после присваивания — поэтому
// не копия, а представление, которое оборачивает функцию при чтении.
function maskSerializers(serializers, redactKeys) {
  if (serializers === null || typeof serializers !== 'object' || serializerViews.has(serializers)) {
    return serializers
  }
  const wrapped = new Map()
  const view = new Proxy(serializers, {
    get(target, key) {
      const serializer = target[key]
      if (typeof key !== 'string' || typeof serializer !== 'function') return serializer
      if (serializer === serializeErrOnce || maskedSerializers.has(serializer)) return serializer
      if (!wrapped.has(serializer)) wrapped.set(serializer, maskSerializer(key, serializer, redactKeys))
      return wrapped.get(serializer)
    },
  })
  serializerViews.add(view)
  return view
}

function maskSerializer(key, serializer, redactKeys) {
  const masked = (value) => sanitize({ [key]: serializer(value) }, { redactKeys })[key]
  maskedSerializers.add(masked)
  return masked
}

// formatters.bindings pino применяет только к base: привязки child() и setBindings() он пишет
// как есть. Маскируем их до pino, чтобы бросающий геттер не уронил вызов: потомки создаются
// через Object.create(родитель) и наследуют обёртки.
function maskBindings(logger, redactKeys) {
  const { child, setBindings } = logger
  logger.child = function (bindings, options) {
    return child.call(this, sanitize(bindings, { redactKeys }), options)
  }
  logger.setBindings = function (bindings) {
    return setBindings.call(this, sanitize(bindings, { redactKeys }))
  }
  return logger
}

// Строка пишется как есть, кроме секретов, и несёт unmasked: true — по нему Alloy тоже не
// маскирует её. Нужна там, где без персональных данных строку не разобрать (сбой доставки заявки).
function logUnmasked(logger, level, fields, msg) {
  const obj = { ...fields, unmasked: true }
  Object.defineProperty(obj, UNMASKED, { value: true })
  logger[level](obj, msg)
}

module.exports = { createLogger, pinoOptions, logUnmasked, resolveLevel }
