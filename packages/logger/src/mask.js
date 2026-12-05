'use strict'

const REDACTED = '[REDACTED]'

// Ключи сравниваются без регистра, `_` и `-`: apiKey, api_key и x-api-key — один секрет.
const normalizeKey = (key) => key.toLowerCase().replace(/[_-]/g, '')

// Секрет ищется по подстроке ключа: accessToken, x-api-key, set-cookie, clientSecret.
const SECRET_PARTS = ['password', 'passwd', 'authorization', 'cookie', 'apikey', 'token', 'secret', 'privatekey']
const NAME_KEYS = new Set([
  'name',
  'fullname',
  'firstname',
  'lastname',
  'middlename',
  'surname',
  'patronymic',
  'fio',
  'contactname',
])
// Свободный текст пользователя: в нём может быть что угодно, частично не скрыть.
const FREE_TEXT_KEYS = new Set(['address', 'comment', 'subject', 'body', 'text', 'html'])

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
// Кандидат в телефон: цифры с разделителями «пробел - ( )», по краям не цифра, не буква
// и не -.: — иначе задели бы UUID, ISO-время, версии и идентификаторы вида ORD-375291234567.
// Точка или двоеточие справа перед пробелом или концом строки — конец фразы, край допустим.
const PHONE_CANDIDATE = /(?<![\p{L}\p{N}\-.:+])(\+?)(\d[\d\s\-()]*\d)(?![\p{L}\p{N}-]|[.:]\S)/gu
// Токен входящего вебхука Bitrix24 — часть пути: /rest/<user>/<token>/<method>.
const WEBHOOK_TOKEN = /(\/rest\/\d+\/)[^/\s?#"']+/g
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g
// Параметр query-строки: секрет ли он, решает тот же разбор ключа, что и для полей.
const QUERY_PARAM = /([?&])([A-Za-z0-9_.\-[\]]+)=([^&#\s"'<>]*)/g
// JWT: заголовок и полезная нагрузка — base64url от JSON, поэтому оба начинаются с eyJ.
const JWT = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]*\.eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*/g

function isPhone(plus, body) {
  if (/[^\d \-()]/.test(body)) return false
  const digits = body.replace(/\D/g, '')
  if (plus) return digits.length >= 10 && digits.length <= 15
  return /^375\d{9}$/.test(digits) || /^[78]\d{10}$/.test(digits)
}

function maskEmail(value) {
  if (typeof value !== 'string') return value
  if (value === '') return ''
  const at = value.lastIndexOf('@')
  if (at <= 0) return REDACTED
  return `${Array.from(value)[0]}***${value.slice(at)}`
}

function maskPhone(value) {
  if (typeof value === 'number') value = String(value)
  if (typeof value !== 'string') return value
  const digits = value.replace(/\D/g, '')
  if (digits === '') return value === '' ? '' : REDACTED
  const plus = value.trim().startsWith('+') ? '+' : ''
  if (digits.length <= 5) return plus + '*'.repeat(digits.length)
  return `${plus}${digits.slice(0, 3)}${'*'.repeat(digits.length - 5)}${digits.slice(-2)}`
}

function maskName(value) {
  if (typeof value !== 'string') return value == null ? value : REDACTED
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${Array.from(word)[0]}***`)
    .join(' ')
}

const isSecretParam = (key) => {
  const k = normalizeKey(key)
  return k === 'signature' || k === 'sig' || SECRET_PARTS.some((part) => k.includes(part))
}

// Секреты, которые попадают в текст: токен вебхука в URL, заголовок Authorization,
// секретные параметры query-строки и JWT.
function scrubSecrets(text) {
  return text
    .replace(WEBHOOK_TOKEN, `$1${REDACTED}`)
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(QUERY_PARAM, (match, sep, key, value) =>
      value !== '' && isSecretParam(key) ? `${sep}${key}=${REDACTED}` : match
    )
    .replace(JWT, REDACTED)
}

function scrub(text) {
  if (typeof text !== 'string') return text
  return scrubSecrets(text)
    .replace(EMAIL, (email) => maskEmail(email))
    .replace(PHONE_CANDIDATE, (match, plus, body) => (isPhone(plus, body) ? maskPhone(match) : match))
}

// Что делать со значением по его ключу: secret, name, text, phone, email или null.
function classifyKey(key, extraSecrets) {
  const k = normalizeKey(key)
  if (k === 'message' || k === 'msg') return null
  if (SECRET_PARTS.some((part) => k.includes(part))) return 'secret'
  if (extraSecrets.some((part) => k.includes(part))) return 'secret'
  if (NAME_KEYS.has(k)) return 'name'
  if (FREE_TEXT_KEYS.has(k)) return 'text'
  if (k.includes('phone')) return 'phone'
  if (k.includes('email')) return 'email'
  return null
}

module.exports = {
  REDACTED,
  normalizeKey,
  classifyKey,
  maskEmail,
  maskPhone,
  maskName,
  scrub,
  scrubSecrets,
}
