'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const { createLogger, logUnmasked, maskEmail, maskName, maskPhone, scrub } = require('..')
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

const CALLBACK = 'https://x.by/cb?token=abc&page=2'
const CALLBACK_MASKED = 'https://x.by/cb?token=[REDACTED]&page=2'
const BEARER_JWT = 'Bearer eyJhbGciOi.eyJzdWIi.c2ln'

test('AC-13: токен в query и JWT скрыты в msg, err.message, err.stack и поле-строке', () => {
  const text = `GET ${CALLBACK} with ${BEARER_JWT} failed`
  const masked = `GET ${CALLBACK_MASKED} with Bearer [REDACTED] failed`
  const line = loggedError(Object.assign(new Error(text), { stack: `Error: ${text}\n    at x` }), text)
  assert.equal(line.msg, masked)
  assert.equal(line.err.message, masked)
  assert.equal(line.err.stack, `Error: ${masked}\n    at x`)
  assert.equal(logged({ note: text }).note, masked)
  assert.equal(JSON.stringify(line).includes('abc'), false)
  assert.equal(JSON.stringify(line).includes('eyJ'), false)
})

test('AC-13: секретные ключи query без учёта регистра, прочие параметры не тронуты', () => {
  for (const key of ['token', 'access_token', 'api_key', 'apikey', 'password', 'secret', 'signature']) {
    for (const variant of [key, key.toUpperCase()]) {
      assert.equal(scrub(`/cb?${variant}=v1&page=2`), `/cb?${variant}=[REDACTED]&page=2`, variant)
    }
  }
  assert.equal(scrub('/cb?page=2&sort=name&q=lamp'), '/cb?page=2&sort=name&q=lamp')
})

test('AC-13: значение в конце строки и перед &', () => {
  assert.equal(scrub('/cb?page=2&token=abc'), '/cb?page=2&token=[REDACTED]')
  assert.equal(scrub('/cb?token=abc&page=2'), '/cb?token=[REDACTED]&page=2')
  assert.equal(scrub('see /cb?page=2&token=abc then retry'), 'see /cb?page=2&token=[REDACTED] then retry')
})

test('AC-13: JWT без слова Bearer', () => {
  const line = logged({ session: { raw: 'jwt eyJhbGciOi.eyJzdWIi.c2ln' } }, 'session eyJhbGciOi.eyJzdWIi.c2ln expired')
  assert.equal(line.msg, 'session [REDACTED] expired')
  assert.equal(line.session.raw, 'jwt [REDACTED]')
})

test('AC-13: секреты в query и JWT скрыты и в строке без маскировки', () => {
  const out = capture()
  const log = withEnv({ LOG_LEVEL: undefined }, () => createLogger({ destination: out }))
  logUnmasked(log, 'error', { url: CALLBACK, auth: 'eyJhbGciOi.eyJzdWIi.c2ln' }, 'Lead not sent')
  assert.equal(out.lines[0].url, CALLBACK_MASKED)
  assert.equal(out.lines[0].auth, '[REDACTED]')
})

// Сценарий AC-20: каждая форма секрета в URL и тексте и то, во что она превращается.
const URL_SECRETS = [
  ['https://x.by/cb#access_token=abc&state=1', 'https://x.by/cb#access_token=[REDACTED]&state=1'],
  ['https://x.by/cb;token=abc?page=2', 'https://x.by/cb;token=[REDACTED]?page=2'],
  ['retry with token=abc now', 'retry with token=[REDACTED] now'],
  ['https://x.by/cb?%74oken=abc&page=2', 'https://x.by/cb?%74oken=[REDACTED]&page=2'],
  [
    'https://s3.amazonaws.com/b/k?X-Amz-Signature=abc&X-Amz-Expires=60',
    'https://s3.amazonaws.com/b/k?X-Amz-Signature=[REDACTED]&X-Amz-Expires=60',
  ],
  [
    'https://s3.amazonaws.com/b/k?X-Amz-Credential=abc&X-Amz-Expires=60',
    'https://s3.amazonaws.com/b/k?X-Amz-Credential=[REDACTED]&X-Amz-Expires=60',
  ],
  ['https://x.by/cb?code=abc&auth=xyz&key=k', 'https://x.by/cb?code=[REDACTED]&auth=[REDACTED]&key=[REDACTED]'],
  ['https://x.by/oauth?code=abc&state=1', 'https://x.by/oauth?code=[REDACTED]&state=1'],
  ['https://maps.x.by/js?key=abc&v=3', 'https://maps.x.by/js?key=[REDACTED]&v=3'],
  ['https://x.by/ws?jwt=abc', 'https://x.by/ws?jwt=[REDACTED]'],
  ['retry with jwt=abc now', 'retry with jwt=[REDACTED] now'],
  ['https://user:pass@host/path?page=2', 'https://[REDACTED]@host/path?page=2'],
]

test('AC-20: секреты в URL скрыты в msg, err.message и поле-строке, остальной URL не меняется', () => {
  for (const [input, expected] of URL_SECRETS) {
    const line = loggedError(new Error(`fetch ${input} failed`), `GET ${input}`)
    assert.equal(line.msg, `GET ${expected}`, input)
    assert.equal(line.err.message, `fetch ${expected} failed`, input)
    assert.equal(logged({ url: input }).url, expected, input)
  }
})

test('AC-20: ключ в верхнем регистре', () => {
  assert.equal(scrub('/cb#ACCESS_TOKEN=abc'), '/cb#ACCESS_TOKEN=[REDACTED]')
  assert.equal(scrub('/cb;TOKEN=abc'), '/cb;TOKEN=[REDACTED]')
  assert.equal(scrub('/s3?x-amz-signature=abc'), '/s3?x-amz-signature=[REDACTED]')
  assert.equal(
    scrub('/a?CODE=abc&KEY=def&JWT=ghi&AUTH=jkl'),
    '/a?CODE=[REDACTED]&KEY=[REDACTED]&JWT=[REDACTED]&AUTH=[REDACTED]'
  )
  assert.equal(scrub('/a?%54OKEN=abc'), '/a?%54OKEN=[REDACTED]')
})

test('AC-20: параметр в конце строки', () => {
  assert.equal(scrub('done token=abc'), 'done token=[REDACTED]')
  assert.equal(scrub('/cb#access_token=abc'), '/cb#access_token=[REDACTED]')
  assert.equal(scrub('/a?page=2;key=abc'), '/a?page=2;key=[REDACTED]')
})

test('AC-20: безопасные ключи URL не трогаются', () => {
  const safe = 'https://x.by/a?page=2&sort=name&utm_source=mail#section=top;view=grid and retry=3'
  assert.equal(scrub(safe), safe)
  assert.equal(
    scrub('https://x.by/a?author=ivan&keyword=lamp&barcode=1'),
    'https://x.by/a?author=ivan&keyword=lamp&barcode=1'
  )
})

// Обычный текст вида ключ=значение: code, auth и key — не секреты вне URL, а секретные
// ключи совпадают только по точному имени.
const PLAIN_PAIRS = 'failed with code=404, auth=ok, key=lead:5, tokens=5, maxTokens=100'

test('AC-20: обычный текст ключ=значение не искажается в msg, err.message и поле-строке', () => {
  const line = loggedError(new Error(PLAIN_PAIRS), PLAIN_PAIRS)
  assert.equal(line.msg, PLAIN_PAIRS)
  assert.equal(line.err.message, PLAIN_PAIRS)
  assert.equal(logged({ note: PLAIN_PAIRS }).note, PLAIN_PAIRS)
})

test('AC-20: code=500 в тексте ошибки сохраняется', () => {
  const line = loggedError(new Error('Bitrix responded with code=500'))
  assert.equal(line.err.message, 'Bitrix responded with code=500')
  assert.equal(line.msg, 'Bitrix responded with code=500')
})

test('AC-20: code, auth и key в тексте не скрываются и в верхнем регистре, секреты в том же тексте — скрываются', () => {
  assert.equal(scrub('CODE=500 AUTH=ok KEY=lead:5 token=abc'), 'CODE=500 AUTH=ok KEY=lead:5 token=[REDACTED]')
})

test('AC-18: телефон после tel: и сразу после двоеточия', () => {
  const line = logged({ note: 'phone:+375 29 123-45-67' }, 'call tel:+375291234567')
  assert.equal(line.msg, 'call tel:+375*******67')
  assert.equal(line.note, 'phone:+375*******67')
  assert.equal(scrub('contact:375291234567, ok'), 'contact:375*******67, ok')
})

test('AC-18: время и порт не задеваются', () => {
  const text = 'at 10:05:11 on host:8080 and :8080, build 375291234567:8080'
  assert.equal(logged({}, text).msg, text)
})

// Сценарий AC-21: значение в кавычках скрывается вместе с кавычками внутри, сами кавычки и
// прочий текст остаются.
const QUOTED_SECRETS = [
  ['token="abc def"', 'token="[REDACTED]"'],
  ["password='abc'", "password='[REDACTED]'"],
  ['password: abc', 'password: [REDACTED]'],
  ['{"token":"abc","page":2}', '{"token":"[REDACTED]","page":2}'],
]

test('AC-21: секреты в кавычках, после двоеточия и в JSON скрыты в msg, err.message и поле-строке', () => {
  for (const [input, expected] of QUOTED_SECRETS) {
    const line = loggedError(new Error(`sent ${input} failed`), `got ${input} back`)
    assert.equal(line.msg, `got ${expected} back`, input)
    assert.equal(line.err.message, `sent ${expected} failed`, input)
    assert.equal(logged({ note: input }).note, expected, input)
  }
})

test('AC-21: экранированная кавычка внутри значения', () => {
  assert.equal(scrub('token="ab\\"c d" then'), 'token="[REDACTED]" then')
  assert.equal(scrub("password='it\\'s x' then"), "password='[REDACTED]' then")
  assert.equal(JSON.parse(scrub(JSON.stringify({ token: 'a"b c', page: 2 }))).page, 2)
})

test('AC-21: JSON с пробелами вокруг двоеточия', () => {
  assert.equal(
    scrub('body { "token" : "abc" , "page" : 2, "password":"p" }'),
    'body { "token" : "[REDACTED]" , "page" : 2, "password":"[REDACTED]" }'
  )
})

test('AC-21: несекретные значения в кавычках и через двоеточие не меняются, секрет внутри них скрыт', () => {
  assert.equal(scrub('status: ok, "page": 2, at 10:05:11'), 'status: ok, "page": 2, at 10:05:11')
  assert.equal(scrub('url="https://x.by/?token=abc"'), 'url="https://x.by/?token=[REDACTED]"')
})

const JWE =
  'eyJhbGciOiJSU0EtT0FFUCIsImVuYyI6IkEyNTZHQ00ifQ.OKOawDo13gRp2ojaHV7LFpZcgV7T6DVZKTyKOMTYUmKoTCVJRgckCL9kiMT03JGe.48V1_ALb6US04U3b.5eym8TW_c8SuK0ltJ3rpYIzOeDQz7TALvtu6UG9oMo4vpzs9tX_EFShS8iB7j6jiSdiwkIr3ajwQzaBtQD_A.XFBoMYUZodetZdvTiFvSkQ'

test('AC-24: JWE из пяти частей и два номера подряд маскируются', () => {
  const line = logged({ note: `session ${JWE}` }, `call 375291234567 375291234568 with ${JWE}`)
  assert.equal(line.msg, 'call 375*******67 375*******68 with [REDACTED]')
  assert.equal(line.note, 'session [REDACTED]')
})

test('AC-24: JWE с пустым ключом', () => {
  assert.equal(scrub('jwe eyJhbGciOiJkaXIifQ..aXY.Y2lwaGVy.dGFn ok'), 'jwe [REDACTED] ok')
})

test('AC-24: три номера подряд', () => {
  assert.equal(
    logged({}, 'call 375291234567 375291234568 375291234569').msg,
    'call 375*******67 375*******68 375*******69'
  )
  assert.equal(scrub('8 912 345 67 89 8 912 345 67 90'), '891******89 891******90')
})

test('AC-24: номер и число через пробел — число не меняется', () => {
  assert.equal(logged({}, 'call 375291234567 42 now').msg, 'call 375*******67 42 now')
  assert.equal(scrub('order 100234 375291234567'), 'order 100234 375*******67')
})
