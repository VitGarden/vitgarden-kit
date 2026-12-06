'use strict'

const pino = require('pino')

const { compileMask, withoutMasking } = require('./mask')
const { sanitize, serializeErr, UNSERIALIZABLE } = require('./sanitize')

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']

// Уровень задаёт сервис; LOG_LEVEL пакет сам не читает.
function resolveLevel(level) {
  if (level === undefined) return 'info'
  if (LEVELS.includes(level)) return level
  throw new TypeError(`logger: unknown level "${level}", expected one of ${LEVELS.join(', ')}`)
}

// Аргументы подстановки в msg pino превращает в текст сам, мимо formatters.log. Объект, который
// не прочитать, уронил бы вызов — такой заменяем пометкой, как в поле записи.
function readableArgs(args) {
  const from = typeof args[0] === 'string' ? 1 : 2
  // msg после объекта полей pino пишет как есть: объект ушёл бы в строку мимо redact, символ —
  // невалидным JSON.
  if (from === 2 && args.length > 1 && typeof args[1] !== 'string') args = [args[0], text(args[1]), ...args.slice(2)]
  if (args.length <= from) return args
  return args.map((arg, i) => (i < from ? arg : readable(arg)))
}

function text(value) {
  if (value === undefined) return value
  try {
    return typeof value === 'object' && value !== null ? '[Object]' : String(value)
  } catch {
    return UNSERIALIZABLE
  }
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
  return {
    level: resolveLevel(options.level),
    redact: compileMask(options.mask).pino,
    base: undefined,
    // context не в привязках: pino дописал бы ключ второй раз за child({ context }) и полем записи.
    // Один ключ — ближайший: поле записи (оно перекрывает mixin) > child > опции логгера.
    mixin: (obj, level, logger) => (logger[CONTEXT] === undefined ? {} : { context: logger[CONTEXT] }),
    timestamp: pino.stdTimeFunctions.isoTime,
    messageKey: 'msg',
    errorKey: 'err',
    // formatters.log уже привёл err к виду { type, message, … };
    // сериализатор ловит только то, что пришло мимо него.
    serializers: { err: serializeErrOnce },
    formatters: {
      level: (label) => ({ level: label }),
      log: (obj) => markSerialized(sanitize(obj)),
    },
    hooks: {
      logMethod(args, method) {
        return method.apply(this, readableArgs(args))
      },
    },
  }
}

const CONTEXT = Symbol('vitgarden.logger.context')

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
  const logger = sanitizeBindings(pino(pinoOptions(options), destination))
  logger[CONTEXT] = options.context || undefined
  return logger
}

// Привязки child() и setBindings() pino пишет мимо formatters: бросающий геттер в них уронил бы
// вызов. Потомки создаются через Object.create(родитель) и наследуют обёртки. Маскировка привязок —
// в redact pino, его pino применяет и к ним.
function sanitizeBindings(logger) {
  const { child, setBindings } = logger
  logger.child = function (bindings, options) {
    const { context, rest } = splitContext(bindings)
    const created = child.call(this, rest, options)
    if (context !== undefined) created[CONTEXT] = context
    return created
  }
  logger.setBindings = function (bindings) {
    const { context, rest } = splitContext(bindings)
    if (context !== undefined) this[CONTEXT] = context
    return setBindings.call(this, rest)
  }
  return logger
}

function splitContext(bindings) {
  const clean = sanitize(bindings)
  if (clean === null || typeof clean !== 'object' || Array.isArray(clean)) return { rest: clean }
  const { context, ...rest } = clean
  return { context, rest }
}

// Строка пишется без частичной маскировки и несёт unmasked: true — по нему Alloy тоже не маскирует
// её; пути mask.redact скрыты всё равно. Нужна там, где без персональных данных строку не разобрать
// (сбой доставки заявки).
function logUnmasked(logger, level, fields, msg) {
  withoutMasking(() => logger[level]({ ...fields, unmasked: true }, msg))
}

module.exports = { createLogger, logUnmasked, resolveLevel }
