'use strict'

// Модуль импортирует instrumentation.ts, который Next собирает и для edge: зависимости Node
// грузятся только внутри функций, после проверки рантайма.
const STATE = Symbol.for('vitgarden.logger.next')

const CONSOLE_LEVELS = { log: 'info', info: 'info', warn: 'warn', error: 'error', debug: 'debug', trace: 'debug' }

const isNode = () => process.env.NEXT_RUNTIME === 'nodejs'

// Свободный текст пакет не разбирает, но console.* Next — не наш код, правило eslint его не
// держит: аргумент, который целиком почта, маскируется как значение под ключом email.
function isEmail(value) {
  const at = value.indexOf('@')
  return at > 0 && at === value.lastIndexOf('@') && value.indexOf('.', at) > at + 1 && !/\s/.test(value)
}

function patchConsole(logger) {
  const { format } = require('node:util')
  const { maskEmail } = require('./mask')
  const masked = (arg) => (typeof arg === 'string' && isEmail(arg) ? maskEmail(arg) : arg)
  for (const [method, level] of Object.entries(CONSOLE_LEVELS)) {
    console[method] = (...args) => {
      const err = args.find((arg) => arg instanceof Error)
      const objects = args.filter((arg) => arg !== err && arg !== null && typeof arg === 'object')
      const primitives = args.filter((arg) => arg !== err && !objects.includes(arg))
      const fields = {}
      if (err) fields.err = err
      if (objects.length > 0) fields.args = objects
      const msg = primitives.length > 0 ? format(...primitives.map(masked)) : err ? err.message : ''
      logger[level](fields, msg)
    }
  }
}

function subscribeRequests(logger) {
  const dc = require('node:diagnostics_channel')
  const { performance } = require('node:perf_hooks')
  const { pathOf, requestFields, requestLevel } = require('./http')
  const started = new WeakMap()

  dc.subscribe('http.server.request.start', ({ request }) => started.set(request, performance.now()))
  dc.subscribe('http.server.response.finish', ({ request, response }) => {
    const path = pathOf(request.url)
    // Статика сборки — сотни строк на страницу без пользы для разбора.
    if (path.startsWith('/_next/static/')) return
    const start = started.get(request)
    const durationMs = start === undefined ? undefined : Math.round(performance.now() - start)
    const status = response.statusCode
    logger[requestLevel(path, status)](requestFields(request.method, path, status, durationMs), 'Request completed')
  })
}

function register(options = {}) {
  if (!isNode() || globalThis[STATE]) return
  const { createLogger } = require('./logger')
  const logger = createLogger({ context: 'next', ...options })
  globalThis[STATE] = { logger }
  patchConsole(logger)
  subscribeRequests(logger)
}

function onRequestError(err, request, context) {
  if (!isNode()) return
  if (!globalThis[STATE]) register()
  const { pathOf } = require('./http')
  globalThis[STATE].logger.error(
    {
      err,
      method: request && request.method,
      path: request && pathOf(request.path),
      routePath: context && context.routePath,
      routeType: context && context.routeType,
    },
    'Request failed'
  )
}

module.exports = { register, onRequestError }
