'use strict'

const REDACTED = '[REDACTED]'

// Ключи сравниваются без регистра, `_` и `-`: apiKey, api_key и x-api-key — один секрет.
const normalizeKey = (key) => key.toLowerCase().replace(/[_-]/g, '')

// Маскировка идёт только по ключу: свободный текст (msg, err.message, строки под прочими
// ключами) пакет не разбирает — страховка по тексту в Alloy (monitoring-vitgarden#18).
// contains — подстрока нормализованного ключа, exact — ключ целиком: session и sid по
// подстроке задели бы sessionCount и inside.
const maskKeys = deepFreeze({
  secret: {
    contains: [
      'password',
      'passwd',
      'pwd',
      'passphrase',
      'authorization',
      'cookie',
      'apikey',
      'token',
      'secret',
      'privatekey',
      'credential',
      'signature',
      'sessionid',
      'sessid',
    ],
    exact: ['session', 'sid', 'connect.sid', 'auth', 'jwt', 'otp', 'pin', 'cvv', 'cvc'],
  },
  name: {
    exact: ['name', 'fullname', 'firstname', 'lastname', 'middlename', 'surname', 'patronymic', 'fio', 'contactname'],
  },
  // Свободный текст пользователя: в нём может быть что угодно, частично не скрыть.
  text: { exact: ['address', 'comment', 'subject', 'body', 'text', 'html'] },
  phone: { contains: ['phone'] },
  email: { contains: ['email'] },
})

function deepFreeze(value) {
  for (const item of Object.values(value)) if (typeof item === 'object') deepFreeze(item)
  return Object.freeze(value)
}

function maskEmail(value) {
  if (typeof value !== 'string') return value
  if (value === '') return ''
  const at = value.lastIndexOf('@')
  if (at <= 0) return REDACTED
  return `${Array.from(value)[0]}***${value.slice(at)}`
}

// Уже замаскированный номер не трогаем: привязки child() маскируются повторно.
const MASKED_PHONE = /^\+?(?:\d{3}\*+\d{2}|\*+)$/

function maskPhone(value) {
  if (typeof value === 'number') value = String(value)
  if (typeof value !== 'string') return value
  if (MASKED_PHONE.test(value)) return value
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

const matches = (k, rule) => (rule.exact || []).includes(k) || (rule.contains || []).some((part) => k.includes(part))

// Что делать со значением по его ключу: secret, name, text, phone, email или null.
function classifyKey(key, extraSecrets) {
  const k = normalizeKey(key)
  if (k === 'message' || k === 'msg') return null
  if (matches(k, maskKeys.secret)) return 'secret'
  if (extraSecrets.some((part) => k.includes(part))) return 'secret'
  for (const kind of ['name', 'text', 'phone', 'email']) if (matches(k, maskKeys[kind])) return kind
  return null
}

module.exports = { REDACTED, maskKeys, normalizeKey, classifyKey, maskEmail, maskPhone, maskName }
