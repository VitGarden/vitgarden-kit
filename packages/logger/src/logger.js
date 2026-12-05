'use strict'

const pino = require('pino')
const format = require('quick-format-unescaped')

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
  // %j и %o получают копию, замаскированную по ключам, как поля; %s — то, что дал бы сам
  // объект, и это уходит под маскировку вместе со всем msg.
  const substitute = (arg) => {
    if (arg === null || typeof arg !== 'object') return arg
    const copy = sanitize(arg, { redactKeys, unmasked })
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
    return Object.prototype.toString.call(value)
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
  return maskBindings(pino(pinoOptions(options), destination), options.redactKeys)
}

// formatters.bindings pino применяет только к base: привязки child() и setBindings() он пишет
// как есть. Потомки создаются через Object.create(родитель) и наследуют обёртки.
function maskBindings(logger, redactKeys) {
  const { child, setBindings } = logger
  logger.child = function (bindings, options) {
    // msgPrefix pino дописывает к msg уже после хуков — маскируем его здесь.
    const prefix = options && typeof options.msgPrefix === 'string' ? { msgPrefix: scrub(options.msgPrefix) } : {}
    return child.call(this, sanitize(bindings, { redactKeys }), options && { ...options, ...prefix })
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
