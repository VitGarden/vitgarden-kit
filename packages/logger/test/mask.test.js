'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const { createLogger, maskEmail, maskName, maskPhone } = require('..')
const { capture, withEnv } = require('./helpers')
const vectors = require('./vectors.json')

function logged(fields, mask, msg = 'Logged') {
  const out = capture()
  const log = withEnv({ LOG_LEVEL: undefined }, () => createLogger({ mask, destination: out }))
  log.error(fields, msg)
  return out.lines[0]
}

const CUSTOMER_MASK = {
  email: ['customer.email'],
  phone: ['customer.phone'],
  name: ['customer.name'],
  redact: ['token', 'customer.address'],
}

const record = () => ({
  customer: {
    email: 'ivan.petrov@gmail.com',
    phone: '+375 29 123-45-67',
    name: 'Ivan Petrov',
    address: 'Minsk, Lenina 1',
  },
  token: 'abc',
  email: 'x@y.by',
  note: 'call ivan.petrov@gmail.com',
})

test('AC-29: пути из mask маскируются по стратегиям, остальное — как есть', () => {
  const err = new Error('send to ivan.petrov@gmail.com failed')
  const line = logged({ ...record(), err }, CUSTOMER_MASK, 'Lead not delivered to ivan.petrov@gmail.com')
  assert.deepEqual(line.customer, {
    email: 'i***@gmail.com',
    phone: '+375*******67',
    name: 'I*** P***',
    address: '[REDACTED]',
  })
  assert.equal(line.token, '[REDACTED]')
  assert.equal(line.email, 'x@y.by')
  assert.equal(line.note, 'call ivan.petrov@gmail.com')
  assert.equal(line.msg, 'Lead not delivered to ivan.petrov@gmail.com')
  assert.equal(line.err.message, 'send to ivan.petrov@gmail.com failed')
})

test('AC-29: без mask та же запись пишется как есть', () => {
  const err = new Error('send to ivan.petrov@gmail.com failed')
  const line = logged({ ...record(), err }, undefined, 'Lead not delivered to ivan.petrov@gmail.com')
  const { time, level, msg, err: written, ...fields } = line
  assert.ok(time && level)
  assert.deepEqual(fields, record())
  assert.equal(msg, 'Lead not delivered to ivan.petrov@gmail.com')
  assert.equal(written.message, 'send to ivan.petrov@gmail.com failed')
})

test('AC-29: путь с * — "*.email" и "items[*].phone"', () => {
  const line = logged(
    {
      email: 'root@x.by',
      customer: { email: 'ivan.petrov@gmail.com' },
      manager: { email: 'a@b.by' },
      items: [{ phone: '+375 29 123-45-67' }, { phone: 375291234568 }, { sku: 1 }],
    },
    { email: ['*.email'], phone: ['items[*].phone'] }
  )
  assert.equal(line.email, 'root@x.by')
  assert.equal(line.customer.email, 'i***@gmail.com')
  assert.equal(line.manager.email, 'a***@b.by')
  assert.deepEqual(line.items, [{ phone: '+375*******67' }, { phone: '375*******68' }, { sku: 1 }])
})

test('AC-29: значение-объект под redact заменяется целиком', () => {
  const line = logged({ bitrix: { auth: { token: 'x', expires: 1 }, id: 7 } }, { redact: ['bitrix.auth'] })
  assert.deepEqual(line.bitrix, { auth: '[REDACTED]', id: 7 })
})

test('AC-29: phone числом', () => {
  assert.equal(logged({ phone: 375291234567 }, { phone: ['phone'] }).phone, '375*******67')
})

const FUNCTIONS = { email: maskEmail, phone: maskPhone, name: maskName }

for (const [strategy, list] of Object.entries(vectors)) {
  test(`AC-29: векторы ${strategy} — значение по пути маскируется как функцией`, () => {
    assert.ok(FUNCTIONS[strategy], `нет стратегии для секции ${strategy}`)
    for (const { in: input, out: expected } of list) {
      assert.equal(FUNCTIONS[strategy](input), expected, JSON.stringify(input))
      const line = logged({ lead: { value: input } }, { [strategy]: ['lead.value'] })
      assert.equal(line.lead.value, expected, `log ${JSON.stringify(input)}`)
    }
  })
}

test('AC-29: путь, которого нет в записи, ничего не добавляет', () => {
  const line = logged(
    { leadId: 5, customer: { id: 1 } },
    { email: ['customer.email', 'manager.email', '*.email'], redact: ['token'] }
  )
  assert.deepEqual(line.customer, { id: 1 })
  assert.equal('token' in line, false)
  assert.equal('manager' in line, false)
  assert.equal(line.leadId, 5)
})

test('AC-29: путь и под redact, и под частичной маской скрывается целиком', () => {
  const line = logged(
    { customer: { email: 'ivan.petrov@gmail.com' } },
    { email: ['*.email'], redact: ['customer.email'] }
  )
  assert.equal(line.customer.email, '[REDACTED]')
})

test('AC-29: неизвестная стратегия и не-массив путей — ошибка создания логгера', () => {
  assert.throws(() => createLogger({ mask: { secret: ['token'] }, destination: capture() }), /unknown mask strategy/)
  assert.throws(() => createLogger({ mask: { email: 'email' }, destination: capture() }), /mask\.email/)
})

test('AC-29: свой toJSON не обходит маскировку по путям', () => {
  const at = new Date('2026-12-06T10:00:00.000Z')
  at.toJSON = () => 'ivan.petrov@gmail.com'
  const line = logged(
    { o: { toJSON: () => ({ email: 'ivan.petrov@gmail.com' }), email: 'ivan@x.by' }, at },
    { email: ['o.email'] }
  )
  assert.deepEqual(line.o, { email: 'i***@x.by' })
  assert.equal(line.at, '2026-12-06T10:00:00.000Z')
})
