'use strict'

const pino = require('pino')

const { sanitize, serializeErr, UNSERIALIZABLE } = require('./sanitize')

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']
const UNMASKED = Symbol('vitgarden.logger.unmasked')

function resolveLevel(value) {
  const level = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return LEVELS.includes(level) ? level : 'info'
}

// Аргументы подстановки в msg pino превращает в текст сам, мимо formatters.log: msg — константа
// (правило eslint), их не маскируем. Но объект, который не прочитать, уронил бы вызов —
// такой заменяем пометкой, как в поле записи.
function readableArgs(args) {
  const from = typeof args[0] === 'string' ? 1 : 2
  if (args.length <= from) return args
  return args.map((arg, i) => (i < from ? arg : readable(arg)))
}

function readable(value) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value
  try {
    String(value)
    const seen = new WeakSet()
    JSON.stringify(value, (key, item) => {
      if (typeof item === 'bigint') return item.toString()
      if (item !== null && typeof item === 'object') {
        if (seen.has(item)) return undefined
        seen.add(item)
      }
      return item
    })
    return value
  } catch {
    return UNSERIALIZABLE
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
    // formatters.log уже привёл err к виду { type, message, … };
    // сериализатор ловит только то, что пришло мимо него.
    serializers: { err: serializeErrOnce },
    formatters: {
      level: (label) => ({ level: label }),
      log: (obj) => markSerialized(sanitize(obj, { redactKeys, unmasked: obj[UNMASKED] === true })),
    },
    hooks: {
      logMethod(args, method) {
        return method.apply(this, readableArgs(args))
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
  const { chindingsSym, serializersSym, formattersSym } = pino.symbols
  // formatters.log из опций child() заменил бы маскировку полей — оставляем корневой.
  const { log } = logger[formattersSym]
  guard(logger, formattersSym, (formatters) => (formatters.log === log ? formatters : { ...formatters, log }))
  guard(logger, chindingsSym, (chindings) => maskChindings(chindings, redactKeys))
  guard(logger, serializersSym, (serializers) => maskSerializers(serializers, redactKeys))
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
