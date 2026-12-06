'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const { createLogger, httpLoggerOptions, logUnmasked } = require('..')
const { capture, runNode, withEnv } = require('./helpers')

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const logger = (options = {}, env = { LOG_LEVEL: undefined }) => {
  const out = capture()
  const log = withEnv(env, () => createLogger({ ...options, destination: out }))
  return { log, out }
}

test('AC-1: запись — одна JSON-строка с time, level, msg и context', () => {
  const { log, out } = logger({ context: 'LeadService' })
  log.info({ leadId: 5 }, 'Lead saved')

  assert.equal(out.text.split('\n').filter(Boolean).length, 1)
  assert.ok(out.text.endsWith('}\n'))
  const [line] = out.lines
  assert.match(line.time, ISO_UTC)
  assert.deepEqual(
    { ...line, time: undefined },
    {
      time: undefined,
      level: 'info',
      msg: 'Lead saved',
      context: 'LeadService',
      leadId: 5,
    }
  )
  assert.equal('pid' in line, false)
  assert.equal('hostname' in line, false)
})

test('AC-1: без level debug не пишется', () => {
  const { log, out } = logger()
  log.debug('Cache miss')
  assert.equal(out.text, '')
})

test('AC-1: level: debug пишет debug', () => {
  const { log, out } = logger({ level: 'debug' })
  log.debug('Cache miss')
  assert.equal(out.lines[0].level, 'debug')
})

test('AC-1: LOG_LEVEL пакет сам не читает', () => {
  const { log, out } = logger({}, { LOG_LEVEL: 'debug' })
  log.debug('Cache miss')
  log.info('Lead saved')
  assert.deepEqual(
    out.lines.map((line) => line.level),
    ['info']
  )
})

test('AC-1: неизвестный уровень — ошибка создания логгера', () => {
  assert.throws(() => createLogger({ level: 'verbose', destination: capture() }), /unknown level "verbose"/)
  assert.throws(() => createLogger({ level: 'INFO', destination: capture() }), /unknown level/)
})

test('AC-1: перевод строки в msg не рвёт строку', () => {
  const { log, out } = logger()
  log.info('first\nsecond')
  assert.equal(out.text.split('\n').filter(Boolean).length, 1)
  assert.equal(out.lines[0].msg, 'first\nsecond')
})

test('AC-1: fatal перед process.exit(1) доходит до stdout', () => {
  const run = runNode(`
    const log = require('.').createLogger({ context: 'Main' })
    log.fatal('Bootstrap failed')
    process.exit(1)
  `)
  assert.equal(run.status, 1)
  const lines = run.lines()
  assert.equal(lines.length, 1)
  assert.equal(lines[0].level, 'fatal')
  assert.equal(lines[0].msg, 'Bootstrap failed')
})

test('AC-1: опция destination получает те же строки, что stdout', () => {
  const run = runNode(`
    const { createLogger } = require('.')
    const captured = []
    const loggers = [createLogger({ context: 'A' }), createLogger({ context: 'A', destination: { write: (s) => captured.push(s) } })]
    for (const log of loggers) log.warn({ orderId: 7, email: 'a@b.by' }, 'Order delayed')
    process.stderr.write(captured.join(''))
  `)
  const withoutTime = (text) => text.replace(/"time":"[^"]+"/g, '')
  assert.equal(run.status, 0, run.stderr)
  assert.notEqual(run.stdout, '')
  assert.equal(withoutTime(run.stderr), withoutTime(run.stdout))
})

class AxiosError extends Error {
  constructor(message) {
    super(message)
    this.name = 'AxiosError'
    this.code = 'ERR_BAD_RESPONSE'
    this.config = { url: 'https://example.by/api', headers: { Authorization: 'Bearer abc' } }
    this.request = { path: '/api', headers: { cookie: 'sid=1' } }
    this.response = { status: 502, data: { phone: '+375 29 123-45-67' } }
  }
}

test('AC-2: в err только type, message, stack, code, без config, request и response', () => {
  const { log, out } = logger()
  log.error({ err: new AxiosError('Request failed with status code 502') }, 'Lead not delivered to Bitrix')

  const [line] = out.lines
  assert.equal(line.msg, 'Lead not delivered to Bitrix')
  assert.deepEqual(Object.keys(line.err).sort(), ['code', 'message', 'stack', 'type'])
  assert.equal(line.err.type, 'AxiosError')
  assert.equal(line.err.code, 'ERR_BAD_RESPONSE')
  assert.match(line.err.stack, /^AxiosError: Request failed with status code 502\n\s+at /)
  assert.equal(out.text.includes('Bearer'), false)
  assert.equal(out.text.split('\n').filter(Boolean).length, 1)
})

test('AC-2: message и stack пишутся как есть, без правки текста', () => {
  const { log, out } = logger()
  const text = 'send to ivan.petrov@gmail.com via https://x.by/cb?token=abc failed'
  const err = new Error(text)
  log.error({ err }, 'Lead not delivered to Bitrix')
  log.error(err)
  const [withMsg, alone] = out.lines
  assert.equal(withMsg.err.message, text)
  assert.equal(withMsg.err.stack, err.stack)
  assert.equal(alone.msg, text)
  assert.equal(alone.err.message, text)
})

test('AC-2: цепочка cause сериализуется рекурсивно', () => {
  const { log, out } = logger()
  const root = new Error('socket hang up')
  root.code = 'ECONNRESET'
  root.config = { headers: { Authorization: 'x' } }
  const middle = new Error('Bitrix unavailable', { cause: root })
  log.error({ err: new Error('Lead not delivered', { cause: middle }) }, 'Lead not delivered to Bitrix')

  const { err } = out.lines[0]
  assert.equal(err.cause.message, 'Bitrix unavailable')
  assert.deepEqual(Object.keys(err.cause.cause).sort(), ['code', 'message', 'stack', 'type'])
  assert.equal(err.cause.cause.code, 'ECONNRESET')
})

test('AC-2: цикл в cause не зацикливает запись', () => {
  const { log, out } = logger()
  const a = new Error('a')
  const b = new Error('b', { cause: a })
  a.cause = b
  log.error({ err: a }, 'Loop')
  const { err } = out.lines[0]
  assert.equal(err.cause.message, 'b')
  assert.equal(err.cause.cause.type, 'Circular')
})

test('AC-2: не-Error в err', () => {
  const { log, out } = logger()
  log.error({ err: 'timeout' }, 'String thrown')
  log.error({ err: { message: 'Bad gateway', code: 502, config: { headers: {} } } }, 'Object thrown')
  const [str, obj] = out.lines
  assert.deepEqual(str.err, { type: 'string', message: 'timeout' })
  assert.deepEqual(obj.err, { type: 'Object', message: 'Bad gateway', code: 502 })
})

test('AC-1: msg не строкой после полей — строка и валидный JSON', () => {
  const { log, out } = logger({ mask: { redact: ['token'] } })
  log.info({ leadId: 5 }, { token: 'tok' })
  log.info({ leadId: 5 }, Symbol('s'))
  log.info({ leadId: 5 }, 5)
  assert.deepEqual(
    out.lines.map((line) => line.msg),
    ['[Object]', 'Symbol(s)', '5']
  )
  assert.equal(out.text.includes('tok'), false)
})

test('AC-1: один ключ context — поле записи > child > опции логгера', () => {
  const { log, out } = logger({ context: 'api', mask: { redact: ['token'] } })
  const child = log.child({ context: 'Child', token: 't' })
  log.info('root')
  child.info('child')
  child.info({ context: 'Field' }, 'field')
  child.child({ leadId: 5 }).info('grandchild')
  log.info({ context: 'Field' }, 'root field')
  child.setBindings({ context: 'Rebound' })
  child.info('rebound')
  const raw = out.text.split('\n').filter(Boolean)
  for (const text of raw) assert.equal(text.split('"context":').length, 2, text)
  assert.deepEqual(
    out.lines.map((line) => line.context),
    ['api', 'Child', 'Field', 'Child', 'Field', 'Rebound']
  )
  assert.equal(out.lines[1].token, '[REDACTED]')
  assert.equal(out.lines[3].leadId, 5)
})

test('AC-2: объект без message в err и cause не выводит своё содержимое', () => {
  const { log, out } = logger({ mask: { email: ['email'], redact: ['token'] } })
  log.error({ err: { email: 'ivan@x.by', token: 'T' } }, 'Object thrown')
  log.error({ err: new Error('x', { cause: { email: 'ivan@x.by' } }) }, 'Cause object')
  const [obj, cause] = out.lines
  assert.deepEqual(obj.err, { type: 'Object', message: '[Object]' })
  assert.deepEqual(cause.err.cause, { type: 'Object', message: '[Object]' })
})

test('AC-2: Error первым аргументом попадает в err', () => {
  const { log, out } = logger()
  log.error(new AxiosError('Request failed with status code 502'), 'Lead not delivered to Bitrix')
  log.error(new AxiosError('Request failed with status code 502'))
  const [withMsg, alone] = out.lines
  assert.equal(withMsg.msg, 'Lead not delivered to Bitrix')
  assert.deepEqual(Object.keys(withMsg.err).sort(), ['code', 'message', 'stack', 'type'])
  assert.equal(alone.msg, 'Request failed with status code 502')
  assert.equal(alone.err.type, 'AxiosError')
})

const lead = () => ({ name: 'Ivan Petrov', phone: '+375 29 123-45-67', apiKey: 'k' })
const LEAD_MASK = { name: ['lead.name'], phone: ['lead.phone'], redact: ['lead.apiKey'] }

test('AC-12: запись без маскировки — данные как есть, unmasked: true, пути mask.redact скрыты', () => {
  const { log, out } = logger({ context: 'LeadService', mask: LEAD_MASK })
  logUnmasked(log, 'error', { lead: lead() }, 'Lead not sent')

  const [line] = out.lines
  assert.equal(line.level, 'error')
  assert.equal(line.msg, 'Lead not sent')
  assert.equal(line.unmasked, true)
  assert.deepEqual(line.lead, { name: 'Ivan Petrov', phone: '+375 29 123-45-67', apiKey: '[REDACTED]' })
})

test('AC-12: обычный вызов с теми же полями маскирует', () => {
  const { log, out } = logger({ mask: LEAD_MASK })
  log.error({ lead: lead() }, 'Lead not sent')
  const [line] = out.lines
  assert.deepEqual(line.lead, { name: 'I*** P***', phone: '+375*******67', apiKey: '[REDACTED]' })
  assert.equal('unmasked' in line, false)
})

test('AC-12: unmasked не протекает в child-логгер', () => {
  const { log, out } = logger({ mask: LEAD_MASK })
  logUnmasked(log, 'error', { lead: lead() }, 'Lead not sent')
  log.child({ context: 'Retry' }).error({ lead: lead() }, 'Lead not sent')
  const child = out.lines[1]
  assert.equal(child.context, 'Retry')
  assert.equal('unmasked' in child, false)
  assert.deepEqual(child.lead, { name: 'I*** P***', phone: '+375*******67', apiKey: '[REDACTED]' })
})

const BOUND = { apiKey: 'k', token: 't', email: 'ivan@x.by', url: '/a' }
const BOUND_MASK = { redact: ['apiKey', 'token'], email: ['email'] }

test('AC-15: привязки child() маскируются как поля', () => {
  const { log, out } = logger({ mask: BOUND_MASK })
  log.child(BOUND).info('x')
  const [line] = out.lines
  assert.equal(line.apiKey, '[REDACTED]')
  assert.equal(line.token, '[REDACTED]')
  assert.equal(line.email, 'i***@x.by')
  assert.equal(line.url, '/a')
  assert.equal(line.msg, 'x')
})

test('AC-15: вложенный child от child', () => {
  const { log, out } = logger({ mask: { ...BOUND_MASK, phone: ['customer_phone'] } })
  log.child({ leadId: 5 }).child(BOUND).child({ customer_phone: '+375 29 123-45-67' }).info('x')
  const [line] = out.lines
  assert.equal(line.leadId, 5)
  assert.equal(line.url, '/a')
  assert.equal(line.apiKey, '[REDACTED]')
  assert.equal(line.token, '[REDACTED]')
  assert.equal(line.email, 'i***@x.by')
  assert.equal(line.customer_phone, '+375*******67')
})

test('AC-15: setBindings маскируется как привязки', () => {
  const { log, out } = logger({ mask: BOUND_MASK })
  const child = log.child({ other: 1 })
  child.setBindings({ apiKey: 'k', email: 'ivan@x.by' })
  child.info('y')
  const [line] = out.lines
  assert.equal(line.apiKey, '[REDACTED]')
  assert.equal(line.email, 'i***@x.by')
})

test('AC-15: привязки /nest и /next (requestId, context) не искажаются', () => {
  const out = capture()
  const http = httpLoggerOptions({ context: 'next', destination: out, mask: { redact: ['*.id'], email: ['email'] } })
  const requestId = '550e8400-e29b-41d4-a716-446655440000'
  http.logger.child({ requestId }).child({ context: 'LeadService' }).info('Lead saved')
  const [line] = out.lines
  assert.equal(line.requestId, requestId)
  assert.equal(line.context, 'LeadService')
})

test('AC-15: unmasked-вызов на child — redact всё равно [REDACTED]', () => {
  const { log, out } = logger({ mask: { ...BOUND_MASK, ...LEAD_MASK, redact: ['apiKey', 'token', 'lead.apiKey'] } })
  logUnmasked(log.child(BOUND), 'error', { lead: lead() }, 'Lead not sent')
  const [line] = out.lines
  assert.equal(line.unmasked, true)
  assert.equal(line.apiKey, '[REDACTED]')
  assert.equal(line.token, '[REDACTED]')
  assert.equal(line.lead.apiKey, '[REDACTED]')
  assert.equal(line.lead.phone, '+375 29 123-45-67')
})

const throwing = () => ({
  id: 7,
  get email() {
    throw new Error('getter failed')
  },
})
const throwingProxy = () =>
  new Proxy(
    { email: 'ivan@x.by' },
    {
      get() {
        throw new Error('proxy failed')
      },
    }
  )

test('AC-22: бросающий геттер и Proxy в поле — [Unserializable], прочие поля пишутся', () => {
  const { log, out } = logger()
  assert.doesNotThrow(() => log.info({ user: throwing(), proxy: throwingProxy(), leadId: 5 }, 'x'))
  const [line] = out.lines
  assert.equal(line.user, '[Unserializable]')
  assert.equal(line.proxy, '[Unserializable]')
  assert.equal(line.leadId, 5)
  assert.equal(line.msg, 'x')
})

test('AC-22: бросающий геттер и Proxy в привязке child()', () => {
  const { log, out } = logger()
  assert.doesNotThrow(() => log.child({ user: throwing(), proxy: throwingProxy(), requestId: 'r1' }).info('x'))
  const [line] = out.lines
  assert.equal(line.user, '[Unserializable]')
  assert.equal(line.proxy, '[Unserializable]')
  assert.equal(line.requestId, 'r1')
})

test('AC-22: бросающий геттер и Proxy аргументом %s', () => {
  const { log, out } = logger()
  assert.doesNotThrow(() => log.info({ leadId: 5 }, 'got %s and %s', throwingProxy(), throwing()))
  assert.doesNotThrow(() => log.info('got %j', throwing()))
  const [first, second] = out.lines
  assert.equal(first.msg, 'got [Unserializable] and [Unserializable]')
  assert.equal(first.leadId, 5)
  assert.equal(second.msg, "got '[Unserializable]'")
})

test('AC-22: вложенный бросающий геттер — пометка на месте объекта, соседи пишутся', () => {
  const { log, out } = logger({ mask: { email: ['lead.email'] } })
  assert.doesNotThrow(() => log.info({ lead: { id: 5, contact: throwing(), email: 'ivan@x.by' } }, 'x'))
  assert.deepEqual(out.lines[0].lead, { id: 5, contact: '[Unserializable]', email: 'i***@x.by' })
})

const USER = { email: 'ivan.petrov@gmail.com', token: 'abc' }
const USER_MASK = {
  email: ['email', 'user.email', 'user.profile.contact.email'],
  redact: ['password', 'apiToken', 'user.token', 'user.profile.contact.token'],
}

test('AC-23: serializers из опций child() не обходят маскировку', () => {
  const { log, out } = logger({ mask: USER_MASK })
  log.child({}, { serializers: { user: (u) => u } }).info({ user: USER }, 'x')
  log.child({ user: USER }, { serializers: { user: (u) => u } }).info('y')
  const [field, binding] = out.lines
  assert.deepEqual(field.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
  assert.deepEqual(binding.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
})

test('AC-23: formatters.log из опций child() не обходит маскировку', () => {
  const { log, out } = logger({ mask: USER_MASK })
  const raw = { formatters: { log: (obj) => ({ ...obj, password: 'S3b' }) } }
  log.child({}, raw).info({ email: 'ivan@x.by', password: 'p' }, 'x')
  Object.getPrototypeOf(log).child.call(log, {}, raw).info({ password: 'p' }, 'y')
  const [first, second] = out.lines
  assert.equal(first.email, 'i***@x.by')
  assert.equal(first.password, '[REDACTED]')
  assert.equal(second.password, '[REDACTED]')
})

test('AC-23: вызов pino-метода через прототип не обходит маскировку', () => {
  const { log, out } = logger({ mask: USER_MASK })
  const proto = Object.getPrototypeOf(log)
  proto.child.call(log, { user: USER }).info('x')
  const child = proto.child.call(log, {}, { serializers: { user: (u) => u } })
  child.info({ user: USER }, 'y')
  proto.setBindings.call(child, { user: USER })
  child.info('z')
  const [first, second, third] = out.lines
  assert.deepEqual(first.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
  assert.deepEqual(second.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
  assert.deepEqual(third.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
})

// Serializer получает уже замаскированное значение, но может вернуть своё — его вывод
// маскируется ещё раз.
test('AC-23: serializer, возвращающий строку', () => {
  const { log, out } = logger({ mask: USER_MASK })
  const serializers = { email: () => 'ivan.petrov@gmail.com', apiToken: () => 'abc' }
  log.child({}, { serializers }).info({ email: 'x', apiToken: 'y' }, 'x')
  assert.equal(out.lines[0].email, 'i***@gmail.com')
  assert.equal(out.lines[0].apiToken, '[REDACTED]')
})

test('AC-23: serializer, возвращающий вложенный объект', () => {
  const { log, out } = logger({ mask: USER_MASK })
  const serializers = {
    user: (u) => ({ profile: { contact: { email: 'ivan.petrov@gmail.com', token: 'abc' } }, id: u.id }),
  }
  log.child({}, { serializers }).info({ user: { id: 5 } }, 'x')
  log.child({ user: { id: 6 } }, { serializers }).info('y')
  for (const [line, id] of [
    [out.lines[0], 5],
    [out.lines[1], 6],
  ]) {
    assert.deepEqual(line.user, { profile: { contact: { email: 'i***@gmail.com', token: '[REDACTED]' } }, id })
  }
})
