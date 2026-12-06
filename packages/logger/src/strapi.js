'use strict'

const { pathOf, requestLevel, requestFields } = require('./http')
const { resolveLevel } = require('./logger')
const { compileMask } = require('./mask')
const { sanitize, serializeErr } = require('./sanitize')

const MESSAGE = Symbol.for('message')
const SPLAT = Symbol.for('splat')

// Уровни winston (npm) Strapi в наши: строки запросов strapi::logger идут уровнем http,
// поэтому level: 'info' соответствует http, а не info.
const FROM_WINSTON = {
  error: 'error',
  warn: 'warn',
  info: 'info',
  http: 'info',
  verbose: 'debug',
  debug: 'debug',
  silly: 'debug',
}
const TO_WINSTON = { fatal: 'error', error: 'error', warn: 'warn', info: 'http', debug: 'silly', trace: 'silly' }
const ORDER = ['trace', 'debug', 'info', 'warn', 'error', 'fatal']

// Формат строки middleware strapi::logger: `GET /api/x?e=1 (12 ms) 200`.
const REQUEST_LINE = /^([A-Z]+) (\S+) \((\d+(?:\.\d+)?) ?ms\) (\d{3})$/

function parseRequest(message) {
  const match = REQUEST_LINE.exec(message)
  if (!match) return null
  return requestFields(match[1], pathOf(match[2]), Number(match[4]), Number(match[3]))
}

function findError(info) {
  if (info instanceof Error) return info
  const splat = info[SPLAT]
  if (Array.isArray(splat)) return splat.find((item) => item instanceof Error)
  return undefined
}

function toRecord(info, options) {
  const record = { time: new Date().toISOString(), level: FROM_WINSTON[info.level] || 'info' }
  if (options.context) record.context = options.context

  let msg = typeof info.message === 'string' ? info.message : ''
  const err = findError(info)
  const request = parseRequest(msg)
  if (request) {
    record.level = requestLevel(request.path, request.status)
    Object.assign(record, request)
    msg = 'Request completed'
  }

  if (!(info instanceof Error)) {
    // winston копирует в info перечислимые поля ошибки из meta — у axios это config и response.
    // Служебные поля строки meta не перезаписывает.
    const skip = new Set(['level', 'message', 'stack', 'time', 'context', 'msg', ...(err ? Object.keys(err) : [])])
    const fields = {}
    for (const key of Object.keys(info)) if (!skip.has(key)) fields[key] = info[key]
    Object.assign(record, sanitize(fields))
  }

  if (err) {
    // winston дописывает сообщение ошибки из meta к сообщению строки через пробел.
    if (err !== info && msg.endsWith(` ${err.message}`)) msg = msg.slice(0, -err.message.length - 1)
    record.err = serializeErr(err)
  } else if (typeof info.stack === 'string') {
    record.err = serializeErr({ type: 'Error', message: msg, stack: info.stack })
  }
  record.msg = msg
  return record
}

// Конфиг config/logger.ts Strapi 5: транспорт остаётся штатный Console, меняются уровень и формат.
function strapiLoggerConfig(options = {}) {
  const threshold = resolveLevel(options.level)
  const { stringify } = compileMask(options.mask)
  const passes = (level) => threshold !== 'silent' && ORDER.indexOf(level) >= ORDER.indexOf(threshold)
  return {
    level: TO_WINSTON[threshold] || 'error',
    silent: threshold === 'silent',
    format: {
      transform(info) {
        const record = toRecord(info, options)
        if (!passes(record.level)) return false
        info[MESSAGE] = stringify(record)
        return info
      },
    },
  }
}

module.exports = { strapiLoggerConfig }
