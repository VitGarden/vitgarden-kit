'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const { runNode } = require('./helpers')

// Логгер Strapi со штатным транспортом Console — в отдельном процессе, чтобы читать stdout.
function strapi(calls, options = {}) {
  const run = runNode(`
    const { createLogger } = require('@strapi/logger')
    const { strapiLoggerConfig } = require('@vitgarden-dev/logger/strapi')
    const log = createLogger({ level: 'http', ...strapiLoggerConfig(${JSON.stringify({ context: 'strapi', ...options })}) })
    ${calls}
  `)
  assert.equal(run.status, 0, run.stderr)
  return run.lines()
}

test('AC-8: строка strapi::logger — method, path без query, status, durationMs; ошибка — в err', () => {
  const lines = strapi(`
    log.http('GET /api/x?e=a@b.by (12 ms) 200')
    const err = new Error('Lead not saved')
    err.config = { headers: { Authorization: 'Bearer t' } }
    log.error(err)
  `)
  assert.equal(lines.length, 2)
  const [request, failure] = lines

  assert.match(request.time, /Z$/)
  assert.deepEqual(
    { ...request, time: undefined },
    {
      time: undefined,
      level: 'info',
      context: 'strapi',
      method: 'GET',
      path: '/api/x',
      status: 200,
      durationMs: 12,
      msg: 'Request completed',
    }
  )

  assert.equal(failure.level, 'error')
  assert.equal(failure.msg, 'Lead not saved')
  assert.deepEqual(Object.keys(failure.err).sort(), ['message', 'stack', 'type'])
  assert.match(failure.err.stack, /^Error: Lead not saved\n/)
  assert.equal(JSON.stringify(lines).includes('Bearer'), false)
})

test('AC-8, AC-30: level: info сохраняет строки запросов, debug отброшен', () => {
  const lines = strapi(
    `
    log.debug('Cache warmed')
    log.verbose('Plugin loaded')
    log.http('POST /api/leads (3 ms) 201')
    log.info('Server started')
  `,
    { level: 'info' }
  )
  assert.deepEqual(
    lines.map((l) => [l.level, l.msg, l.status]),
    [
      ['info', 'Request completed', 201],
      ['info', 'Server started', undefined],
    ]
  )
})

test('AC-8, AC-30: поля meta по путям из mask маскируются, сообщение — как есть', () => {
  const [line] = strapi(
    `log.warn('Email bounced', { email: 'ivan.petrov@gmail.com', apiToken: 't', lead: { name: 'Ivan Petrov', id: 5 } })`,
    { mask: { email: ['email'], redact: ['apiToken'], name: ['lead.name'] } }
  )
  assert.equal(line.msg, 'Email bounced')
  assert.equal(line.email, 'i***@gmail.com')
  assert.equal(line.apiToken, '[REDACTED]')
  assert.deepEqual(line.lead, { name: 'I*** P***', id: 5 })
})

test('AC-8: без mask поля meta пишутся как есть', () => {
  const [line] = strapi(`log.warn('Email bounced', { email: 'ivan.petrov@gmail.com', leadId: 5 })`)
  assert.equal(line.email, 'ivan.petrov@gmail.com')
  assert.equal(line.leadId, 5)
})

test('AC-8: Error в meta попадает в err, поля ошибки не протекают', () => {
  const lines = strapi(`
    const err = new Error('send to ivan.petrov@gmail.com failed')
    err.code = 'ECONNREFUSED'
    err.response = { data: { phone: '+375291234567' } }
    log.error('Lead not delivered to Bitrix', err)
    log.error('Lead not delivered to Bitrix', { err, leadId: 5 })
  `)
  for (const line of lines) {
    assert.equal(line.msg, 'Lead not delivered to Bitrix')
    assert.equal(line.err.message, 'send to ivan.petrov@gmail.com failed')
    assert.equal(line.err.code, 'ECONNREFUSED')
    assert.equal('response' in line, false)
    assert.equal('response' in line.err, false)
  }
  assert.equal(lines[1].leadId, 5)
})

test('AC-8: поля meta не перезаписывают time, context и msg', () => {
  const [line] = strapi(`log.info('Lead saved', { time: 'zzz', context: 'evil', msg: 'other', leadId: 5 })`)
  assert.match(line.time, /Z$/)
  assert.equal(line.context, 'strapi')
  assert.equal(line.msg, 'Lead saved')
  assert.equal(line.leadId, 5)
})

test('#25: 404 и 405 — debug и не видны при level: info, прочие 4xx — warn', () => {
  const calls = `
    log.http('GET /wp-login.php (2 ms) 404')
    log.http('POST /api/header (1 ms) 405')
    log.http('POST /api/leads (3 ms) 400')
  `
  assert.deepEqual(
    strapi(calls, { level: 'debug' }).map(({ status, level }) => [status, level]),
    [
      [404, 'debug'],
      [405, 'debug'],
      [400, 'warn'],
    ]
  )
  assert.deepEqual(
    strapi(calls, { level: 'info' }).map(({ status }) => status),
    [400]
  )
})
