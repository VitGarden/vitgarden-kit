'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const { createLogger, logUnmasked } = require('..')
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
