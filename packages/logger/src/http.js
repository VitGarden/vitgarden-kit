'use strict'

const { randomUUID } = require('node:crypto')

const { createLogger } = require('./logger')

const pathOf = (url) => (url || '').split('?')[0]

const isHealth = (path) => path === '/health' || path.startsWith('/health/')

// 404 и 405 — это почти всегда сканеры (`/wp-login.php`, `/.env`, `POST /`): на warn они
// тонут среди настоящих предупреждений. Остальные 4xx отвечает обработчик — их оставляем warn.
const UNROUTED = new Set([404, 405])

function requestLevel(path, status, err) {
  if (err || status >= 500) return 'error'
  if (UNROUTED.has(status)) return 'debug'
  if (status >= 400) return 'warn'
  if (isHealth(path)) return 'debug'
  return 'info'
}

// Строка запроса — только эти поля: тела, заголовки, cookie и query несут токены и
// персональные данные.
const requestFields = (method, path, status, durationMs) => ({ method, path, status, durationMs })

const REQUEST_ID = /^[\w.:-]{1,128}$/

function requestId(req, res) {
  const header = req.headers['x-request-id']
  const id = typeof header === 'string' && REQUEST_ID.test(header) ? header : randomUUID()
  res.setHeader('x-request-id', id)
  return id
}

function httpLoggerOptions(options = {}) {
  const url = (req) => req.originalUrl || req.url
  return {
    logger: createLogger(options),
    // Записи внутри запроса несут только requestId, без объектов req и res.
    quietReqLogger: true,
    quietResLogger: true,
    wrapSerializers: false,
    customAttributeKeys: { reqId: 'requestId' },
    genReqId: requestId,
    customLogLevel: (req, res, err) => requestLevel(pathOf(url(req)), res.statusCode, err),
    customSuccessMessage: () => 'Request completed',
    customErrorMessage: () => 'Request failed',
    customSuccessObject: (req, res, value) =>
      requestFields(req.method, pathOf(url(req)), res.statusCode, value.responseTime),
    customErrorObject: (req, res, err, value) => ({
      ...requestFields(req.method, pathOf(url(req)), res.statusCode, value.responseTime),
      err,
    }),
  }
}

module.exports = { httpLoggerOptions, pathOf, requestLevel, requestFields }
