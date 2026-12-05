'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const { createLogger, maskEmail, maskName, maskPhone, scrub } = require('..')
const { capture, withEnv } = require('./helpers')
const vectors = require('./vectors.json')

function logged(fields, msg = 'Logged', options = {}) {
  const out = capture()
  const log = withEnv({ LOG_LEVEL: undefined }, () => createLogger({ ...options, destination: out }))
  log.info(fields, msg)
  return out.lines[0]
}

const SECRETS = {
  password: 'p1',
  Authorization: 'Bearer abc',
  'set-cookie': ['sid=1'],
  apiKey: 'k1',
  accessToken: 'a1',
  refreshToken: 'r1',
  secret: 's1',
  token: 't1',
}

test('AC-3: значения секретных ключей на глубине 4+ и в массивах — [REDACTED]', () => {
  const line = logged({ a: { b: { c: { d: { ...SECRETS, list: [{ ...SECRETS }] } } } } })
  const deep = line.a.b.c.d
  for (const key of Object.keys(SECRETS)) {
    assert.equal(deep[key], '[REDACTED]', key)
    assert.equal(deep.list[0][key], '[REDACTED]', `list ${key}`)
  }
})

test('AC-3: ключи без учёта регистра', () => {
  const line = logged({ PASSWORD: 'p', authorization: 'x', ApiKey: 'k' })
  assert.deepEqual(line, { ...line, PASSWORD: '[REDACTED]', authorization: '[REDACTED]', ApiKey: '[REDACTED]' })
})

test('AC-3: значение-объект заменяется целиком', () => {
  const line = logged({ credentials: { token: { value: 'x', expires: 1 } }, secret: { id: 1, key: 'k' } })
  assert.equal(line.credentials.token, '[REDACTED]')
  assert.equal(line.secret, '[REDACTED]')
})

test('AC-3: ключи из redactKeys', () => {
  const line = logged({ webhookUrl: 'https://x', nested: { webhook_url: 'y' }, other: 1 }, 'Logged', {
    redactKeys: ['webhookUrl'],
  })
  assert.equal(line.webhookUrl, '[REDACTED]')
  assert.equal(line.nested.webhook_url, '[REDACTED]')
  assert.equal(line.other, 1)
})

test('AC-3: snake_case и kebab-case ключи', () => {
  const line = logged({ api_key: 'k', 'x-api-key': 'k', access_token: 'a', 'X-Auth-Token': 't' })
  for (const key of ['api_key', 'x-api-key', 'access_token', 'X-Auth-Token']) assert.equal(line[key], '[REDACTED]', key)
})

test('AC-3: токен в URL вебхука скрыт в строке', () => {
  const url = 'https://vitgarden.bitrix24.by/rest/1/q1w2e3r4t5y6/crm.lead.add.json'
  const line = logged({ url }, `POST ${url} failed`)
  const masked = 'https://vitgarden.bitrix24.by/rest/1/[REDACTED]/crm.lead.add.json'
  assert.equal(line.url, masked)
  assert.equal(line.msg, `POST ${masked} failed`)
})

test('AC-4: имя частично, адрес и комментарий — [REDACTED]', () => {
  const line = logged({ fullName: 'Ivan Petrov', address: 'Minsk, Lenina 1', comment: 'call after 18:00' })
  assert.equal(line.fullName, 'I*** P***')
  assert.equal(line.address, '[REDACTED]')
  assert.equal(line.comment, '[REDACTED]')
})

test('AC-4: кириллица, одно слово, лишние пробелы, не-строка', () => {
  const line = logged({ name: 'Иван', firstName: 'Ivan', lastName: '  Petrov  Sidorov ', fio: 42, contactName: null })
  assert.equal(line.name, 'И***')
  assert.equal(line.firstName, 'I***')
  assert.equal(line.lastName, 'P*** S***')
  assert.equal(line.fio, '[REDACTED]')
  assert.equal(line.contactName, null)
})

test('AC-4: ключи name, firstName, lastName, fio, contactName, subject, body', () => {
  const line = logged({
    name: 'Ivan',
    firstName: 'Ivan',
    lastName: 'Petrov',
    fio: 'Petrov Ivan',
    contactName: 'Ivan',
    subject: 'Order',
    body: '<p>Hi</p>',
  })
  assert.deepEqual(line, {
    ...line,
    name: 'I***',
    firstName: 'I***',
    lastName: 'P***',
    fio: 'P*** I***',
    contactName: 'I***',
    subject: '[REDACTED]',
    body: '[REDACTED]',
  })
})

test('AC-4: ключи с phone и email по подстроке', () => {
  const line = logged({
    customer_phone: '+375 29 123-45-67',
    user_email: 'ivan.petrov@gmail.com',
    phoneNumber: 375291234567,
  })
  assert.equal(line.customer_phone, '+375*******67')
  assert.equal(line.user_email, 'i***@gmail.com')
  assert.equal(line.phoneNumber, '375*******67')
})

function loggedError(err, msg) {
  const out = capture()
  const log = withEnv({ LOG_LEVEL: undefined }, () => createLogger({ destination: out }))
  if (msg === undefined) log.error(err)
  else log.error({ err }, msg)
  return out.lines[0]
}

test('AC-5: почта в err.message и err.stack, телефон в msg', () => {
  const line = loggedError(new Error('send to ivan.petrov@gmail.com failed'), 'call +375 29 123-45-67')
  assert.equal(line.msg, 'call +375*******67')
  assert.equal(line.err.message, 'send to i***@gmail.com failed')
  assert.match(line.err.stack, /^Error: send to i\*\*\*@gmail\.com failed\n/)
  assert.equal(JSON.stringify(line).includes('ivan.petrov'), false)
})

test('AC-5: телефоны без плюса и в скобках', () => {
  assert.equal(logged({}, 'call 375291234567').msg, 'call 375*******67')
  assert.equal(logged({}, 'call +7 (912) 345-67-89').msg, 'call +791******89')
})

test('AC-5: телефон перед точкой или двоеточием в конце фразы', () => {
  assert.equal(logged({}, 'позвоните +375 29 123-45-67.').msg, 'позвоните +375*******67.')
  assert.equal(logged({}, 'call 375291234567: done').msg, 'call 375*******67: done')
  assert.equal(logged({}, 'build 375291234567.5').msg, 'build 375291234567.5')
})

test('AC-5: строка первым аргументом маскируется', () => {
  const out = capture()
  const log = withEnv({ LOG_LEVEL: undefined }, () => createLogger({ destination: out }))
  log.info('call +375 29 123-45-67 from ivan.petrov@gmail.com')
  assert.equal(out.lines[0].msg, 'call +375*******67 from i***@gmail.com')
})

test('AC-5: две почты в строке и строки в любых полях', () => {
  const line = logged({ note: { history: ['from a@b.by to c.d@e.com'] } }, 'from a@b.by to c.d@e.com')
  assert.equal(line.msg, 'from a***@b.by to c***@e.com')
  assert.deepEqual(line.note.history, ['from a***@b.by to c***@e.com'])
})

test('AC-5: Error единственным аргументом', () => {
  const line = loggedError(new Error('send to ivan.petrov@gmail.com failed'))
  assert.equal(line.msg, 'send to i***@gmail.com failed')
  assert.equal(line.err.message, 'send to i***@gmail.com failed')
})

test('AC-5: epoch-ms, длительность, UUID, ISO-время и orderId не тронуты', () => {
  const text =
    'at 1733400000000 took 1234 ms lead 550e8400-e29b-41d4-a716-446655440000 at 2026-12-05T10:00:00.000Z order ORD-375291234567 orderId 100234'
  const line = logged(
    {
      startedAt: 1733400000000,
      durationMs: 1234,
      orderId: 'ORD-375291234567',
      requestId: '550e8400-e29b-41d4-a716-446655440000',
    },
    text
  )
  assert.equal(line.msg, text)
  assert.equal(line.startedAt, 1733400000000)
  assert.equal(line.orderId, 'ORD-375291234567')
  assert.equal(line.requestId, '550e8400-e29b-41d4-a716-446655440000')
})

test('AC-5: строка алерта остаётся дословно', () => {
  assert.equal(logged({}, 'not delivered to Bitrix by lead-gateway').msg, 'not delivered to Bitrix by lead-gateway')
})

test('AC-6: функции дают ровно значения из D4', () => {
  assert.equal(maskEmail('ivan.petrov@gmail.com'), 'i***@gmail.com')
  assert.equal(maskPhone('+375 29 123-45-67'), '+375*******67')
  assert.equal(maskName('Ivan Petrov'), 'I*** P***')
})

test('AC-6: локальная часть из 1 символа и пустая строка', () => {
  assert.equal(maskEmail('a@b.by'), 'a***@b.by')
  assert.equal(maskEmail(''), '')
  assert.equal(maskPhone(''), '')
  assert.equal(maskName(''), '')
  assert.equal(scrub(''), '')
})

const FUNCTIONS = { email: maskEmail, phone: maskPhone, name: maskName, text: scrub }
// Ключ, под которым значение маскируется так же, как функцией.
const FIELDS = { email: 'email', phone: 'phone', name: 'fullName', text: 'note' }

for (const [kind, list] of Object.entries(vectors)) {
  test(`AC-6: векторы ${kind} — функция и лог дают одно и то же`, () => {
    for (const { in: input, out: expected } of list) {
      assert.equal(FUNCTIONS[kind](input), expected, JSON.stringify(input))
      const line = logged({ [FIELDS[kind]]: input }, kind === 'text' ? input || 'empty' : 'Logged')
      assert.equal(line[FIELDS[kind]], expected, `log ${JSON.stringify(input)}`)
      if (kind === 'text' && input) assert.equal(line.msg, expected, `msg ${JSON.stringify(input)}`)
    }
  })
}
