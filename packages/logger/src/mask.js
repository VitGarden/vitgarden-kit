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

// Начало только на краю ряда символов адреса: иначе на длинной строке без @ поиск с каждой
// позиции заново проходит весь ряд — квадратичное время.
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
// Кандидат в телефон: цифры с разделителями «пробел - ( )», по краям не цифра, не буква
// и не -.: — иначе задели бы UUID, ISO-время, версии и идентификаторы вида ORD-375291234567.
// Точка или двоеточие справа перед пробелом или концом строки — конец фразы, край допустим.
// Двоеточие слева допустимо (tel:, phone:), кроме как после цифры — это время или порт.
const PHONE_CANDIDATE = /(?<![\p{L}\p{N}\-.+])(?<!\d:)(\+?)(\d[\d\s\-()]*\d)(?![\p{L}\p{N}-]|[.:]\S)/gu
// Токен входящего вебхука Bitrix24 — часть пути: /rest/<user>/<token>/<method>.
const WEBHOOK_TOKEN = /(\/rest\/\d+\/)[^/\s?#"']+/g
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g
// Ключ перед «=» или «:», возможно в кавычках, как в JSON. Начало только на краю ключа —
// иначе длинный ряд без разделителя проходится с каждой позиции. Значение разбирает
// scrubKeyValues: несекретное не поглощается, внутри него тоже ищутся секреты.
const KEY_SEP = /(?<![A-Za-z0-9_.%\-[\]])(["']?)([A-Za-z0-9_.%\-[\]]+)\1[ \t]*([:=])[ \t]*/g
const VALUE_AFTER_EQ = /[^&#;?\s"'<>]*/y
const VALUE_AFTER_COLON = /[^&#;?\s"'<>,{}]*/y
// Логин и пароль в URL: https://user:pass@host/.
const USERINFO = /(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^\s/?#@]+@/g
// JWT: заголовок и полезная нагрузка — base64url от JSON, поэтому оба начинаются с eyJ.
// JWE: из пяти частей JSON только заголовок, ключ может быть пустым.
const JWT =
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]*\.(?:eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*|[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g

const isPhoneDigits = (plus, digits) =>
  plus
    ? digits.length >= 10
    : (digits.length === 12 && digits.startsWith('375')) || (digits.length === 11 && /^[78]/.test(digits))

function isPhone(plus, body) {
  if (/[^\d \-()]/.test(body)) return false
  const digits = body.replace(/\D/g, '')
  return digits.length <= 15 && isPhoneDigits(plus, digits)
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

// В тексте секрет ищется по точному имени ключа: по подстроке задели бы tokens=5,
// maxTokens=100, author, keyword. Authorization не здесь — его значение снимает BEARER.
const SECRET_TEXT_KEYS = new Set([
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authtoken',
  'sessiontoken',
  'securitytoken',
  'csrftoken',
  'xsrftoken',
  'xamzsecuritytoken',
  'apikey',
  'xapikey',
  'apisecret',
  'password',
  'passwd',
  'secret',
  'clientsecret',
  'privatekey',
  'signature',
  'sig',
  'xamzsignature',
  'xamzcredential',
  'xgoogsignature',
  'xgoogcredential',
  'jwt',
  'cookie',
  'setcookie',
])
// Слишком общие слова: секрет только в URL — после ?, &, # или ;. В тексте code=404,
// auth=ok и key=lead:5 — обычные данные.
const SECRET_URL_KEYS = new Set(['code', 'auth', 'key'])
const URL_PARAM_START = new Set(['?', '&', '#', ';'])

function decodeKey(key) {
  try {
    return decodeURIComponent(key)
  } catch {
    return key
  }
}

// user[token] и data.token — тот же token.
const lastKeySegment = (key) =>
  decodeKey(key)
    .split(/[.[\]]/)
    .filter(Boolean)
    .pop() || ''

function isSecretPair(text, start, quote, key, sep) {
  const k = normalizeKey(lastKeySegment(key))
  if (SECRET_TEXT_KEYS.has(k)) return true
  return quote === '' && sep === '=' && SECRET_URL_KEYS.has(k) && URL_PARAM_START.has(text[start - 1])
}

const QUOTED = { '"': /"(?:[^"\\]|\\[\s\S])*"/y, "'": /'(?:[^'\\]|\\[\s\S])*'/y }

// Пары ключ=значение и ключ: значение где угодно: в query, во фрагменте (#access_token=),
// после «;», в тексте, в кавычках и в JSON. Значение в кавычках скрывается целиком, с
// экранированными кавычками внутри, сами кавычки остаются.
function scrubKeyValues(text) {
  let out = ''
  let copied = 0
  // Незакрытая кавычка не закроется и дальше: без этого строка из «token="» — квадратичная.
  const unclosed = { '"': Infinity, "'": Infinity }
  KEY_SEP.lastIndex = 0
  let match
  while ((match = KEY_SEP.exec(text)) !== null) {
    const [, quote, key, sep] = match
    if (!isSecretPair(text, match.index, quote, key, sep)) continue
    const at = KEY_SEP.lastIndex
    const open = text[at]
    let from = at
    let to
    if ((open === '"' || open === "'") && at < unclosed[open]) {
      const quoted = QUOTED[open]
      quoted.lastIndex = at
      if (quoted.test(text)) {
        from = at + 1
        to = quoted.lastIndex - 1
      } else {
        unclosed[open] = at
      }
    }
    if (to === undefined) {
      if (open === '"' || open === "'") from = at + 1
      const value = sep === '=' ? VALUE_AFTER_EQ : VALUE_AFTER_COLON
      value.lastIndex = from
      value.test(text)
      to = value.lastIndex
    }
    if (to === from) continue
    out += text.slice(copied, from) + REDACTED
    copied = to
    KEY_SEP.lastIndex = to
  }
  return copied === 0 ? text : out + text.slice(copied)
}

// Секреты, которые попадают в текст: токен вебхука в URL, заголовок Authorization, логин
// и пароль в URL, секретные пары ключ=значение и JWT.
function scrubSecrets(text) {
  const masked = text
    .replace(WEBHOOK_TOKEN, `$1${REDACTED}`)
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(USERINFO, `$1${REDACTED}@`)
  return scrubKeyValues(masked).replace(JWT, REDACTED)
}

function scrub(text) {
  if (typeof text !== 'string') return text
  return scrubSecrets(text)
    .replace(EMAIL, (email) => maskEmail(email))
    .replace(PHONE_CANDIDATE, (match, plus, body) => (isPhone(plus, body) ? maskPhone(match) : maskPhonesIn(match)))
}

// Номера через пробел склеиваются в одного кандидата: ищем номер с каждого слова, наращивая
// по слову. Больше 15 цифр номером не станет — на старт не больше 15 слов, время линейное.
function maskPhonesIn(candidate) {
  const parts = candidate.split(/(\s+)/)
  if (parts.length === 1) return candidate
  let out = ''
  let i = 0
  while (i < parts.length) {
    const end = phoneEnd(parts, i)
    if (end === -1) {
      out += parts[i] + (parts[i + 1] || '')
      i += 2
    } else {
      out += maskPhone(parts.slice(i, end + 1).join('')) + (parts[end + 1] || '')
      i = end + 2
    }
  }
  return out
}

// Части берутся из кандидата PHONE_CANDIDATE — в них только цифры и разделители номера.
function phoneEnd(parts, start) {
  const plus = parts[start].startsWith('+')
  if (!/^\+?\d/.test(parts[start])) return -1
  let digits = ''
  for (let end = start; end < parts.length; end += 2) {
    const part = parts[end]
    for (let i = 0; i < part.length; i++) if (part[i] >= '0' && part[i] <= '9') digits += part[i]
    if (digits.length > 15) return -1
    const last = part[part.length - 1]
    if (last >= '0' && last <= '9' && isPhoneDigits(plus, digits)) return end
  }
  return -1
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
