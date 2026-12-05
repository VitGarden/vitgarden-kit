'use strict'

const { REDACTED, normalizeKey, classifyKey, maskEmail, maskPhone, maskName, scrub, scrubSecrets } = require('./mask')

const MAX_DEPTH = 10
const UNSERIALIZABLE = '[Unserializable]'

// Ошибка — только то, что нужно для разбора: config, request и response axios несут
// заголовки с токенами и тела с персональными данными.
function serializeErr(value, options = {}, seen = new WeakSet()) {
  const text = options.unmasked ? scrubSecrets : scrub
  if (value === null || typeof value !== 'object') {
    return { type: typeof value, message: text(String(value)) }
  }
  if (seen.has(value)) return { type: 'Circular', message: '[Circular]' }
  seen.add(value)

  const out = {
    type: errType(value),
    message: text(typeof value.message === 'string' ? value.message : safeString(value)),
  }
  if (typeof value.stack === 'string') out.stack = text(value.stack)
  if (typeof value.code === 'string' || typeof value.code === 'number') out.code = value.code
  if (value.cause !== undefined) out.cause = serializeErr(value.cause, options, seen)
  return out
}

function errType(value) {
  // Уже сериализованная ошибка: сериализатор вызывается повторно — pino, pino-http, nestjs-pino.
  if (!(value instanceof Error) && typeof value.type === 'string') return value.type
  if (typeof value.name === 'string' && value.name !== '') return value.name
  return value.constructor && value.constructor.name ? value.constructor.name : 'Object'
}

function safeString(value) {
  try {
    return JSON.stringify(sanitize(value)) ?? String(value)
  } catch {
    return String(value)
  }
}

function sanitize(value, options = {}) {
  const extraSecrets = (options.redactKeys || []).map(normalizeKey)
  return walk(value, { unmasked: !!options.unmasked, extraSecrets }, new WeakSet(), 0)
}

function walk(value, ctx, seen, depth) {
  if (typeof value === 'string') return ctx.unmasked ? scrubSecrets(value) : scrub(value)
  if (value === null || typeof value !== 'object') return value
  // Бросающий геттер или Proxy не должен ронять вызывающий код: объект, который не
  // прочитать, заменяется пометкой, а вне корня записи — пометкой целиком.
  try {
    return walkObject(value, ctx, seen, depth)
  } catch {
    seen.delete(value)
    return UNSERIALIZABLE
  }
}

function walkObject(value, ctx, seen, depth) {
  if (value instanceof Error) return serializeErr(value, ctx)
  if (value instanceof Date) return value
  // Содержимое буфера — чаще всего тело запроса или файла: в лог только размер.
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return `[binary ${value.byteLength} bytes]`
  if (seen.has(value)) return '[Circular]'
  if (depth >= MAX_DEPTH) return '[Object]'
  seen.add(value)

  let out
  if (Array.isArray(value)) {
    out = value.map((item) => walk(item, ctx, seen, depth + 1))
  } else {
    out = {}
    for (const key of Object.keys(value)) {
      // В корне записи прочие поля сохраняются, даже если одно не прочитать.
      if (depth > 0) out[key] = walkEntry(key, value[key], ctx, seen, depth)
      else {
        try {
          out[key] = walkEntry(key, value[key], ctx, seen, depth)
        } catch {
          out[key] = UNSERIALIZABLE
        }
      }
    }
  }
  seen.delete(value)
  return out
}

function walkEntry(key, value, ctx, seen, depth) {
  if (value === undefined) return undefined
  // Свой toJSON JSON.stringify вызвал бы уже после маскировки.
  if (key === 'toJSON' && typeof value === 'function') return undefined
  if (key === 'err' || key === 'error') {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return serializeErr(value, ctx)
  }
  const kind = classifyKey(key, ctx.extraSecrets)
  if (kind === 'secret') return value === null ? null : REDACTED
  if (ctx.unmasked || kind === null || value === null) return walk(value, ctx, seen, depth + 1)
  if (kind === 'text') return REDACTED
  if (kind === 'name') return maskName(value)
  if (typeof value === 'string' || typeof value === 'number') {
    return kind === 'phone' ? maskPhone(value) : maskEmail(String(value))
  }
  return walk(value, ctx, seen, depth + 1)
}

module.exports = { sanitize, serializeErr, UNSERIALIZABLE }
