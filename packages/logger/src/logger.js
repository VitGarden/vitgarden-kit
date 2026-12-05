'use strict'

const pino = require('pino')

const { scrub, scrubSecrets } = require('./mask')
const { sanitize, serializeErr } = require('./sanitize')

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
  // pino подставляет аргументы %s, %j, %o и %O в msg уже после хуков, мимо formatters.log —
  // маскируем их здесь, как поля.
  const substitute = (arg) => {
    if (typeof arg === 'string') return text(arg)
    if (arg === null || typeof arg !== 'object') return arg
    return arg instanceof Error
      ? errorArg(sanitize(arg, { redactKeys, unmasked }))
      : sanitize(arg, { redactKeys, unmasked })
  }
  if (typeof first === 'string') return [text(first), ...rest.map(substitute)]
  if (rest.length === 0) return [first]
  const [msg, ...params] = rest
  return [first, typeof msg === 'string' ? text(msg) : msg, ...params.map(substitute)]
}

// Ошибка после маскировки — простой объект: %j и %o дают его JSON, а %s — «Error: message»,
// как у самой ошибки.
function errorArg(err) {
  Object.defineProperty(err, 'toString', { value: () => `${err.type}: ${err.message}` })
  return err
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
    serializers: { err: (err) => (isSerialized(err) ? err : serializeErr(err)) },
    formatters: {
      level: (label) => ({ level: label }),
      bindings: (bindings) => sanitize(bindings, { redactKeys }),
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

function createLogger(options = {}) {
  const destination = options.destination || pino.destination({ dest: 1, sync: true })
  return pino(pinoOptions(options), destination)
}

// Строка пишется как есть, кроме секретов, и несёт unmasked: true — по нему Alloy тоже не
// маскирует её. Нужна там, где без персональных данных строку не разобрать (сбой доставки заявки).
function logUnmasked(logger, level, fields, msg) {
  const obj = { ...fields, unmasked: true }
  Object.defineProperty(obj, UNMASKED, { value: true })
  logger[level](obj, msg)
}

module.exports = { createLogger, pinoOptions, logUnmasked, resolveLevel }
