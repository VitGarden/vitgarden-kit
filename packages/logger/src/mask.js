'use strict'

const Redact = require('@pinojs/redact')

const REDACTED = '[REDACTED]'

function maskEmail(value) {
  if (typeof value !== 'string') return value
  if (value === '') return ''
  const at = value.lastIndexOf('@')
  if (at <= 0) return REDACTED
  return `${Array.from(value)[0]}***${value.slice(at)}`
}

// Уже замаскированный номер не трогаем: путь под двумя шаблонами (a.phone и *.phone)
// redact pino маскирует дважды.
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

function partial(mask) {
  const apply = (value) => {
    if (value == null) return value
    if (typeof value === 'string' || typeof value === 'number') return mask(value)
    // Массив почт или телефонов — поэлементно; объект частично не скрыть — целиком.
    if (Array.isArray(value)) return value.map(apply)
    return REDACTED
  }
  return apply
}

// Порядок — приоритет: путь и под redact, и под частичной маской скрывается целиком.
const STRATEGIES = {
  redact: (value) => (value == null ? value : REDACTED),
  name: maskName,
  phone: partial(maskPhone),
  email: partial((value) => maskEmail(String(value))),
}
const ORDER = Object.keys(STRATEGIES)

// Сегменты пути — тем же разбором, что у pino: a.b, a[0], a["b-c"], *.
const SEGMENT = /[^.[\]]+|\[([^[\]]*?)\]/g

const segments = (path) =>
  Array.from(path.matchAll(SEGMENT), (match) =>
    match[1] !== undefined ? match[1].replace(/^(["'`])(.*)\1$/, '$2') : match[0]
  )

// censor pino зовётся синхронно внутри вызова лога — флага на время вызова достаточно.
let unmaskedDepth = 0

function withoutMasking(fn) {
  unmaskedDepth++
  try {
    return fn()
  } finally {
    unmaskedDepth--
  }
}

// Что маскировать, задаёт сервис — пути полей по стратегиям; без mask пакет не маскирует ничего.
// Пути уходят в redact pino: он маскирует и привязки child(), и вывод serializers, а censor по
// конкретному пути выбирает стратегию.
function compileMask(mask) {
  if (mask === undefined) return { pino: undefined, stringify: JSON.stringify }
  if (mask === null || typeof mask !== 'object' || Array.isArray(mask)) {
    throw new TypeError('logger: mask must be an object of path lists')
  }
  const rules = []
  for (const [strategy, paths] of Object.entries(mask)) {
    if (!ORDER.includes(strategy)) {
      throw new TypeError(`logger: unknown mask strategy "${strategy}", expected one of ${ORDER.join(', ')}`)
    }
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== 'string' || path === '')) {
      throw new TypeError(`logger: mask.${strategy} must be an array of paths`)
    }
    for (const path of paths) rules.push({ strategy, path, segments: segments(path) })
  }
  rules.sort((a, b) => ORDER.indexOf(a.strategy) - ORDER.indexOf(b.strategy))
  if (rules.length === 0) return { pino: undefined, stringify: JSON.stringify }

  // Первый сегмент-* pino передаёт символом, а не именем ключа.
  const matches = (rule, path) =>
    rule.segments.length === path.length &&
    rule.segments.every((segment, i) => segment === '*' || (typeof path[i] !== 'symbol' && segment === String(path[i])))

  const censor = (value, path) => {
    const rule = rules.find((item) => matches(item, path))
    if (!rule) return REDACTED
    if (unmaskedDepth > 0 && rule.strategy !== 'redact') return value
    return STRATEGIES[rule.strategy](value)
  }

  const paths = [...new Set(rules.map((rule) => rule.path))]
  return {
    pino: { paths, censor },
    stringify: Redact({ paths, censor, serialize: JSON.stringify, strict: false }),
  }
}

module.exports = { REDACTED, compileMask, withoutMasking, maskEmail, maskPhone, maskName }
