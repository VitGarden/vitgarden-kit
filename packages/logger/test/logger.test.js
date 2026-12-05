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

test('AC-1: debug при уровне по умолчанию не пишется', () => {
  const { log, out } = logger()
  log.debug('Cache miss')
  assert.equal(out.text, '')
})

test('AC-1: LOG_LEVEL=debug пишет debug', () => {
  const { log, out } = logger({}, { LOG_LEVEL: 'debug' })
  log.debug('Cache miss')
  assert.equal(out.lines[0].level, 'debug')
})

test('AC-1: неизвестный LOG_LEVEL — уровень info без падения', () => {
  const { log, out } = logger({}, { LOG_LEVEL: 'verbose' })
  log.debug('Cache miss')
  log.info('Lead saved')
  assert.deepEqual(
    out.lines.map((line) => line.level),
    ['info']
  )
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

test('AC-12: запись без маскировки — данные как есть, unmasked: true, секреты скрыты', () => {
  const { log, out } = logger({ context: 'LeadService' })
  logUnmasked(log, 'error', { lead: lead() }, 'Lead not sent')

  const [line] = out.lines
  assert.equal(line.level, 'error')
  assert.equal(line.msg, 'Lead not sent')
  assert.equal(line.unmasked, true)
  assert.deepEqual(line.lead, { name: 'Ivan Petrov', phone: '+375 29 123-45-67', apiKey: '[REDACTED]' })
})

test('AC-12: обычный вызов с теми же полями маскирует', () => {
  const { log, out } = logger()
  log.error({ lead: lead() }, 'Lead not sent')
  const [line] = out.lines
  assert.deepEqual(line.lead, { name: 'I*** P***', phone: '+375*******67', apiKey: '[REDACTED]' })
  assert.equal('unmasked' in line, false)
})

test('AC-12: unmasked не протекает в child-логгер', () => {
  const { log, out } = logger()
  logUnmasked(log, 'error', { lead: lead() }, 'Lead not sent')
  log.child({ context: 'Retry' }).error({ lead: lead() }, 'Lead not sent')
  const child = out.lines[1]
  assert.equal(child.context, 'Retry')
  assert.equal('unmasked' in child, false)
  assert.deepEqual(child.lead, { name: 'I*** P***', phone: '+375*******67', apiKey: '[REDACTED]' })
})

test('AC-14: объект в %j и строка в %s маскируются как поля', () => {
  const { log, out } = logger()
  log.info('data %j', { password: 'p', email: 'ivan.petrov@gmail.com' })
  log.info('to %s', '+375 29 123-45-67')
  const [data, to] = out.lines
  assert.equal(data.msg, 'data {"password":"[REDACTED]","email":"i***@gmail.com"}')
  assert.equal(to.msg, 'to +375*******67')
})

test('AC-14: вложенный объект и массив в %o и %O', () => {
  const { log, out } = logger()
  log.info({ leadId: 5 }, 'lead %o', { contact: { fullName: 'Ivan Petrov', phone: '+375 29 123-45-67' } })
  log.info('list %O', [{ apiKey: 'k' }, 'ivan.petrov@gmail.com'])
  const [lead, list] = out.lines
  assert.equal(lead.leadId, 5)
  assert.equal(lead.msg, 'lead {"contact":{"fullName":"I*** P***","phone":"+375*******67"}}')
  assert.equal(list.msg, 'list [{"apiKey":"[REDACTED]"},"i***@gmail.com"]')
})

test('AC-14: Error как аргумент подстановки', () => {
  const { log, out } = logger()
  const err = new Error('send to ivan.petrov@gmail.com failed')
  err.config = { headers: { Authorization: 'Bearer t' } }
  log.error('failed: %s', err)
  log.error('failed: %j', err)
  const [asString, asJson] = out.lines
  assert.equal(asString.msg, 'failed: Error: send to i***@gmail.com failed')
  const json = JSON.parse(asJson.msg.slice('failed: '.length))
  assert.deepEqual(Object.keys(json).sort(), ['message', 'stack', 'type'])
  assert.equal(json.message, 'send to i***@gmail.com failed')
  assert.equal(JSON.stringify(out.lines).includes('ivan.petrov'), false)
  assert.equal(JSON.stringify(out.lines).includes('Bearer'), false)
})

test('AC-14: %d, %i, %f и %% не ломаются', () => {
  const { log, out } = logger()
  log.info({ leadId: 5 }, 'took %d ms, %i tries, ratio %f, 100%% done by %s', 12.5, 3.9, 0.5, 'worker')
  assert.equal(out.lines[0].msg, 'took 12.5 ms, 3 tries, ratio 0.5, 100% done by worker')
})

const BOUND = { url: '/a?token=abc', apiKey: 'k', email: 'ivan@x.by' }

test('AC-15: привязки child() маскируются как поля', () => {
  const { log, out } = logger()
  log.child(BOUND).info('x')
  const [line] = out.lines
  assert.equal(line.url, '/a?token=[REDACTED]')
  assert.equal(line.apiKey, '[REDACTED]')
  assert.equal(line.email, 'i***@x.by')
  assert.equal(line.msg, 'x')
})

test('AC-15: msgPrefix child() маскируется', () => {
  const { log, out } = logger()
  log.child({}, { msgPrefix: 'ivan@x.by token=abc ' }).info('x')
  assert.equal(out.lines[0].msg, 'i***@x.by token=[REDACTED] x')
})

test('AC-15: вложенный child от child', () => {
  const { log, out } = logger()
  log.child({ leadId: 5 }).child(BOUND).child({ customer_phone: '+375 29 123-45-67' }).info('x')
  const [line] = out.lines
  assert.equal(line.leadId, 5)
  assert.equal(line.url, '/a?token=[REDACTED]')
  assert.equal(line.apiKey, '[REDACTED]')
  assert.equal(line.email, 'i***@x.by')
  assert.equal(line.customer_phone, '+375*******67')
})

test('AC-15: child с redactKeys и setBindings', () => {
  const { log, out } = logger({ redactKeys: ['webhookUrl'] })
  const child = log.child({ webhookUrl: 'https://x.by/hook', other: 1 })
  child.info('x')
  child.setBindings({ apiKey: 'k', email: 'ivan@x.by' })
  child.info('y')
  const [first, second] = out.lines
  assert.equal(first.webhookUrl, '[REDACTED]')
  assert.equal(first.other, 1)
  assert.equal(second.apiKey, '[REDACTED]')
  assert.equal(second.email, 'i***@x.by')
})

test('AC-15: привязки /nest и /next (requestId, context) не искажаются', () => {
  const out = capture()
  const http = withEnv({ LOG_LEVEL: undefined }, () => httpLoggerOptions({ context: 'next', destination: out }))
  const requestId = '550e8400-e29b-41d4-a716-446655440000'
  http.logger.child({ requestId }).child({ context: 'LeadService' }).info('Lead saved')
  const [line] = out.lines
  assert.equal(line.requestId, requestId)
  assert.equal(line.context, 'LeadService')
})

test('AC-15: unmasked-вызов на child — секреты всё равно [REDACTED]', () => {
  const { log, out } = logger()
  logUnmasked(log.child(BOUND), 'error', { lead: lead() }, 'Lead not sent')
  const [line] = out.lines
  assert.equal(line.unmasked, true)
  assert.equal(line.url, '/a?token=[REDACTED]')
  assert.equal(line.apiKey, '[REDACTED]')
  assert.equal(line.lead.apiKey, '[REDACTED]')
  assert.equal(line.lead.phone, '+375 29 123-45-67')
})

const LONG = 100_000
const LONG_STRINGS = {
  'без @': 'a'.repeat(LONG),
  'без @ с множеством точек': 'a.'.repeat(LONG / 2),
  'из одних цифр': '1'.repeat(LONG),
  'длинный номер-подобный ряд цифр': '1 2-3('.repeat(LONG / 6),
  'из точек и дефисов': '.-'.repeat(LONG / 2),
  'много почт подряд': 'ivan.petrov@gmail.com '.repeat(LONG / 22),
  'домен из точек после @': `a@${'b.'.repeat(LONG / 2)}`,
  'ключи без =': '&a'.repeat(LONG / 2),
  'короткие числа через пробел': '1 '.repeat(LONG / 2),
  'незакрытые кавычки после секретного ключа': 'token="'.repeat(LONG / 7),
  'пары через двоеточие': 'a:'.repeat(LONG / 2),
}

for (const [name, text] of Object.entries(LONG_STRINGS)) {
  test(`AC-16: строка ${name} в msg, поле и %s пишется быстрее 100 мс`, () => {
    const { log, out } = logger()
    for (const write of [() => log.info(text), () => log.info({ note: text }, 'x'), () => log.info('x %s', text)]) {
      const started = performance.now()
      write()
      assert.ok(performance.now() - started < 100, `${Math.round(performance.now() - started)} ms`)
    }
    assert.equal(out.lines.length, 3)
  })
}

test('AC-16: много почт подряд маскируются все', () => {
  const { log, out } = logger()
  log.info('ivan.petrov@gmail.com '.repeat(1000))
  assert.equal(out.lines[0].msg, 'i***@gmail.com '.repeat(1000))
})

test('AC-19: Buffer и Uint8Array в поле — [binary N bytes]', () => {
  const { log, out } = logger()
  log.info({ payload: Buffer.from('ivan.petrov@gmail.com'), raw: new Uint8Array(3), nested: [Buffer.alloc(0)] }, 'x')
  const [line] = out.lines
  assert.equal(line.payload, '[binary 21 bytes]')
  assert.equal(line.raw, '[binary 3 bytes]')
  assert.deepEqual(line.nested, ['[binary 0 bytes]'])
})

test('AC-19: свой toJSON не обходит маскировку', () => {
  const { log, out } = logger()
  log.info({ leadId: 5, o: { toJSON: () => ({ password: 'X' }), email: 'ivan@x.by' } }, 'x')
  const [line] = out.lines
  assert.deepEqual(line.o, { email: 'i***@x.by' })
  assert.equal(line.leadId, 5)
})

test('AC-19: число-телефон через %d и %s маскируется', () => {
  const { log, out } = logger()
  log.info('call %d', 375291234567)
  log.info({ leadId: 5 }, 'call %s', 375291234567)
  log.info('call %i now', 375291234567)
  assert.deepEqual(
    out.lines.map((line) => line.msg),
    ['call 375*******67', 'call 375*******67', 'call 375*******67 now']
  )
})

test('AC-19: почта из своего toString через %s маскируется', () => {
  const { log, out } = logger()
  class Contact {
    toString() {
      return 'ivan.petrov@gmail.com'
    }
  }
  log.info('to %s', new Contact())
  log.info('to %s', { toString: () => 'ivan.petrov@gmail.com' })
  assert.deepEqual(
    out.lines.map((line) => line.msg),
    ['to i***@gmail.com', 'to i***@gmail.com']
  )
})

test('AC-19: обычные числа через %d и %s не меняются', () => {
  const { log, out } = logger()
  log.info('order %d at %d took %s ms', 100234, 1733400000000, 1234)
  assert.equal(out.lines[0].msg, 'order 100234 at 1733400000000 took 1234 ms')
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
  const { log, out } = logger()
  assert.doesNotThrow(() => log.info({ lead: { id: 5, contact: throwing(), email: 'ivan@x.by' } }, 'x'))
  assert.deepEqual(out.lines[0].lead, { id: 5, contact: '[Unserializable]', email: 'i***@x.by' })
})

const USER = { email: 'ivan.petrov@gmail.com', token: 'abc' }

test('AC-23: serializers из опций child() не обходят маскировку', () => {
  const { log, out } = logger()
  log.child({}, { serializers: { user: (u) => u } }).info({ user: USER }, 'x')
  log.child({ user: USER }, { serializers: { user: (u) => u } }).info('y')
  const [field, binding] = out.lines
  assert.deepEqual(field.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
  assert.deepEqual(binding.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
})

test('AC-23: formatters.log из опций child() не обходит маскировку', () => {
  const { log, out } = logger()
  const raw = { formatters: { log: (obj) => ({ ...obj, password: 'S3b' }) } }
  log.child({}, raw).info({ email: 'ivan@x.by', password: 'p' }, 'x')
  Object.getPrototypeOf(log).child.call(log, {}, raw).info({ password: 'p' }, 'y')
  const [first, second] = out.lines
  assert.equal(first.email, 'i***@x.by')
  assert.equal(first.password, '[REDACTED]')
  assert.equal(second.password, '[REDACTED]')
})

test('AC-23: вызов pino-метода через прототип не обходит маскировку', () => {
  const { log, out } = logger()
  const proto = Object.getPrototypeOf(log)
  proto.child.call(log, { user: USER }).info('x')
  const child = proto.child.call(log, {}, { serializers: { user: (u) => u }, msgPrefix: 'ivan@x.by ' })
  child.info({ user: USER }, 'y')
  proto.setBindings.call(child, { user: USER })
  child.info('z')
  const [first, second, third] = out.lines
  assert.deepEqual(first.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
  assert.deepEqual(second.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
  assert.equal(second.msg, 'i***@x.by y')
  assert.deepEqual(third.user, { email: 'i***@gmail.com', token: '[REDACTED]' })
})

// Serializer получает уже замаскированное значение, но может добавить своё — его вывод
// маскируется ещё раз.
const LEAKED = 'ivan.petrov@gmail.com token=abc'

test('AC-23: serializer, возвращающий строку', () => {
  const { log, out } = logger()
  log.child({}, { serializers: { user: () => LEAKED } }).info({ user: USER }, 'x')
  assert.equal(out.lines[0].user, 'i***@gmail.com token=[REDACTED]')
})

test('AC-23: serializer, возвращающий вложенный объект', () => {
  const { log, out } = logger()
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
