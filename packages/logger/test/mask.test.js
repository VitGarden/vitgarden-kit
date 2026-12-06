'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const { createLogger, maskEmail, maskKeys, maskName, maskPhone } = require('..')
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
  const line = logged({ bitrix: { token: { value: 'x', expires: 1 } }, secret: { id: 1, key: 'k' } })
  assert.equal(line.bitrix.token, '[REDACTED]')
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
  log.error({ ...LEAD, err }, msg)
  return out.lines[0]
}

const LEAD = {
  email: 'ivan.petrov@gmail.com',
  phone: '+375 29 123-45-67',
  name: 'Ivan Petrov',
  note: 'call ivan.petrov@gmail.com',
  file: Buffer.alloc(16),
}

test('AC-25: значения под ключами словаря маскируются, свободный текст не меняется', () => {
  const err = new Error('send to ivan.petrov@gmail.com failed')
  const line = loggedError(err, 'Lead not delivered to ivan.petrov@gmail.com')
  assert.equal(line.email, 'i***@gmail.com')
  assert.equal(line.phone, '+375*******67')
  assert.equal(line.name, 'I*** P***')
  assert.equal(line.note, 'call ivan.petrov@gmail.com')
  assert.equal(line.file, '[binary 16 bytes]')
  assert.equal(line.msg, 'Lead not delivered to ivan.petrov@gmail.com')
  assert.equal(line.err.message, 'send to ivan.petrov@gmail.com failed')
  assert.equal(line.err.stack, err.stack)
})

test('AC-25: телефон числом', () => {
  assert.equal(logged({ phone: 375291234567 }).phone, '375*******67')
})

const FUNCTIONS = { email: maskEmail, phone: maskPhone, name: maskName }
// Ключ, под которым значение маскируется так же, как функцией.
const FIELDS = { email: 'email', phone: 'phone', name: 'fullName' }

for (const [kind, list] of Object.entries(vectors)) {
  test(`AC-25: векторы ${kind} — функция и значение под ключом дают одно и то же`, () => {
    assert.ok(FUNCTIONS[kind], `нет правила для секции ${kind}`)
    for (const { in: input, out: expected } of list) {
      assert.equal(FUNCTIONS[kind](input), expected, JSON.stringify(input))
      assert.equal(logged({ [FIELDS[kind]]: input })[FIELDS[kind]], expected, `log ${JSON.stringify(input)}`)
    }
  })
}

test('AC-25: пустая строка и null', () => {
  const line = logged({ email: '', phone: '', name: '', user_email: null, customer_phone: null, fullName: null })
  assert.deepEqual(line, {
    ...line,
    email: '',
    phone: '',
    name: '',
    user_email: null,
    customer_phone: null,
    fullName: null,
  })
})

test('AC-25: ключи по подстроке: customer_phone, user_email', () => {
  const line = logged({ customer_phone: '+375 29 123-45-67', user_email: 'ivan.petrov@gmail.com' })
  assert.equal(line.customer_phone, '+375*******67')
  assert.equal(line.user_email, 'i***@gmail.com')
})

test('AC-25: массив под ключом почты или телефона — поэлементно, объект — [REDACTED]', () => {
  const line = logged({
    emails: ['ivan.petrov@gmail.com', 'a@b.by'],
    phones: ['+375 29 123-45-67'],
    email: { value: 'ivan.petrov@gmail.com' },
    emailVerified: true,
  })
  assert.deepEqual(line.emails, ['i***@gmail.com', 'a***@b.by'])
  assert.deepEqual(line.phones, ['+375*******67'])
  assert.equal(line.email, '[REDACTED]')
  assert.equal(line.emailVerified, true)
})

test('AC-26: распространённые имена секретов и ключ из redactKeys — [REDACTED]', () => {
  const keys = ['pwd', 'session', 'sid', 'PHPSESSID', 'x-auth-token', 'db_password', 'secret_key', 'webhookUrl']
  const line = logged(Object.fromEntries(keys.map((key) => [key, 'v'])), 'Logged', { redactKeys: ['webhookUrl'] })
  for (const key of keys) assert.equal(line[key], '[REDACTED]', key)
})

test('AC-26: регистр, _ и -', () => {
  const keys = ['PWD', 'Session', 'SID', 'phpsessid', 'X_AUTH_TOKEN', 'dbPassword', 'secret-key', 'WEBHOOK_URL']
  const line = logged(Object.fromEntries(keys.map((key) => [key, 'v'])), 'Logged', { redactKeys: ['webhookUrl'] })
  for (const key of keys) assert.equal(line[key], '[REDACTED]', key)
})

test('AC-26: безопасные ключи page, status, code, sessionCount не трогаются', () => {
  const safe = { page: 2, status: 'ok', code: 404, sessionCount: 3 }
  assert.deepEqual(logged(safe), { ...logged(safe), ...safe })
})

test('AC-26: экспорт словаря совпадает с тем, что маскируется', () => {
  const { contains, exact } = maskKeys.secret
  const fields = {}
  for (const part of contains) fields[`my_${part}_value`] = 'v'
  for (const key of exact) fields[key] = 'v'
  const line = logged(fields)
  for (const key of Object.keys(fields)) assert.equal(line[key], '[REDACTED]', key)
  for (const [kind, sample, masked] of [
    ['name', 'Ivan Petrov', 'I*** P***'],
    ['text', 'call me', '[REDACTED]'],
  ]) {
    const byKey = logged(Object.fromEntries(maskKeys[kind].exact.map((key) => [key, sample])))
    for (const key of maskKeys[kind].exact) assert.equal(byKey[key], masked, key)
  }
  assert.equal(logged({ [`x${maskKeys.phone.contains[0]}`]: '375291234567' }).xphone, '375*******67')
  assert.equal(logged({ [`x${maskKeys.email.contains[0]}`]: 'a@b.by' }).xemail, 'a***@b.by')
  assert.throws(() => {
    maskKeys.secret.exact.push('x')
  })
})
