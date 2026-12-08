'use strict'

require('reflect-metadata')

const assert = require('node:assert/strict')
const { after, before, describe, test } = require('node:test')

const { BadRequestException, Controller, Get, Logger: NestLogger, Module, Param } = require('@nestjs/common')
const { NestFactory } = require('@nestjs/core')
const express = require('express')
const { Logger, LoggerModule } = require('nestjs-pino')
const pinoHttp = require('pino-http')

const { httpLoggerOptions } = require('@vitgarden-dev/logger')
const { nestLoggerParams } = require('@vitgarden-dev/logger/nest')
const { capture } = require('./helpers')

// Уровень debug — чтобы увидеть строку /health; уровень и маска приходят опциями адаптера.
const OPTIONS = { context: 'api', level: 'debug', mask: { email: ['customer.email'], redact: ['customer.token'] } }
const CUSTOMER = { email: 'ivan.petrov@gmail.com', token: 'abc', id: 5 }

const decorate = (target, key, ...decorators) =>
  Reflect.decorate(decorators, target.prototype, key, Object.getOwnPropertyDescriptor(target.prototype, key))

// Без синтаксиса декораторов: тест — обычный CommonJS, как и пакет.
async function nestApp(out) {
  const handlerLog = new NestLogger('LeadsController')
  class LeadsController {
    lead(id) {
      if (id !== '7') throw new BadRequestException('Bad lead id')
      handlerLog.log('Lead requested')
      handlerLog.log({ customer: CUSTOMER, msg: 'Lead customer' })
      return { id }
    }
    fail() {
      throw new Error('Database down')
    }
    health() {
      return 'ok'
    }
  }
  Reflect.decorate([Controller()], LeadsController)
  decorate(LeadsController, 'lead', Get('leads/:id'))
  Param('id')(LeadsController.prototype, 'lead', 0)
  decorate(LeadsController, 'fail', Get('fail'))
  decorate(LeadsController, 'health', Get('health'))

  class AppModule {}
  Reflect.decorate(
    [
      Module({
        imports: [LoggerModule.forRoot(nestLoggerParams({ ...OPTIONS, destination: out }))],
        controllers: [LeadsController],
      }),
    ],
    AppModule
  )

  const app = await NestFactory.create(AppModule, { bufferLogs: true })
  app.useLogger(app.get(Logger))
  await app.listen(0, '127.0.0.1')
  return { server: app.getHttpServer(), close: () => app.close() }
}

async function expressApp(out) {
  const app = express()
  app.use(pinoHttp(httpLoggerOptions({ ...OPTIONS, destination: out })))
  app.get('/leads/:id', (req, res) => {
    if (req.params.id !== '7') return res.status(400).json({ message: 'Bad lead id' })
    req.log.info({ context: 'LeadsController' }, 'Lead requested')
    req.log.info({ context: 'LeadsController', customer: CUSTOMER }, 'Lead customer')
    res.json({ id: req.params.id })
  })
  app.get('/fail', () => {
    throw new Error('Database down')
  })
  app.get('/health', (req, res) => res.send('ok'))
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  return { server, close: () => new Promise((resolve) => server.close(resolve)) }
}

const STACKS = { Nest: nestApp, Express: expressApp }

for (const [name, start] of Object.entries(STACKS)) {
  describe(`AC-7, AC-30: ${name}`, () => {
    let app
    let out

    before(async () => {
      out = capture()
      app = await start(out)
    })
    after(() => app.close())

    async function request(path, headers = {}) {
      const { port } = app.server.address()
      const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers })
      await res.text()
      const bare = path.split('?')[0]
      // Строка запроса пишется на finish ответа — он может прийти чуть позже клиента.
      for (let i = 0; i < 100; i++) {
        const lines = out.lines.filter((line) => line.path === bare && line.method)
        if (lines.length > 0) return { res, lines }
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      throw new Error(`no request line for ${path}`)
    }

    test(`${name}: одна строка на запрос — method, path, status, durationMs без query, заголовков и cookie`, async () => {
      const { lines } = await request('/leads/7?email=a@b.by', {
        Cookie: 'sid=s3cr3t',
        Authorization: 'Bearer t0ken',
      })
      assert.equal(lines.length, 1)
      const [line] = lines
      assert.equal(line.level, 'info')
      assert.equal(line.msg, 'Request completed')
      assert.equal(line.method, 'GET')
      assert.equal(line.path, '/leads/7')
      assert.equal(line.status, 200)
      assert.equal(typeof line.durationMs, 'number')
      assert.equal('req' in line, false)
      assert.equal('res' in line, false)

      const handler = out.lines.find((l) => l.msg === 'Lead requested')
      assert.equal(handler.context, 'LeadsController')
      assert.equal(handler.requestId, line.requestId)
      assert.equal('req' in handler, false)
      assert.equal('res' in handler, false)

      for (const leaked of ['a@b.by', 'email=', 's3cr3t', 't0ken', 'cookie', 'headers']) {
        assert.equal(out.text.toLowerCase().includes(leaked.toLowerCase()), false, leaked)
      }
    })

    test(`${name}: context из опций — в строке один ключ context, у хендлера — свой`, async () => {
      const { lines } = await request('/leads/7')
      assert.equal(lines.at(-1).context, 'api')
      const raw = out.text.split('\n').filter(Boolean)
      for (const text of raw) assert.ok(text.split('"context":').length <= 2, text)
      const handler = out.lines.filter((l) => l.msg === 'Lead requested').at(-1)
      assert.equal(handler.context, 'LeadsController')
    })

    test(`${name}: mask из опций адаптера маскирует записи внутри запроса`, async () => {
      const { lines } = await request('/leads/7')
      const line = out.lines.filter((l) => l.customer).at(-1)
      assert.deepEqual(line.customer, { email: 'i***@gmail.com', token: '[REDACTED]', id: 5 })
      assert.equal(line.requestId, lines.at(-1).requestId)
    })

    test(`${name}: 4xx — warn`, async () => {
      const { lines } = await request('/leads/bad')
      assert.equal(lines[0].status, 400)
      assert.equal(lines[0].level, 'warn')
    })

    test(`${name}: 5xx — error с err`, async () => {
      const { lines } = await request('/fail')
      assert.equal(lines[0].status, 500)
      assert.equal(lines[0].level, 'error')
      assert.equal(typeof lines[0].err.message, 'string')
      assert.deepEqual(
        Object.keys(lines[0].err).filter((k) => !['type', 'message', 'stack', 'code', 'cause'].includes(k)),
        []
      )
    })

    test(`${name}: /health — debug, виден при level: debug из опций адаптера`, async () => {
      const { lines } = await request('/health')
      assert.equal(lines[0].status, 200)
      assert.equal(lines[0].level, 'debug')
    })

    test(`${name}: 404 — одна строка debug`, async () => {
      const { lines } = await request('/nope?x=1')
      assert.equal(lines.length, 1)
      assert.equal(lines[0].status, 404)
      assert.equal(lines[0].level, 'debug')
    })

    test(`${name}: requestId из x-request-id в строке запроса и в записях внутри него`, async () => {
      const { res, lines } = await request('/leads/7', { 'x-request-id': 'req-42' })
      assert.equal(lines.at(-1).requestId, 'req-42')
      assert.equal(res.headers.get('x-request-id'), 'req-42')
      const handler = out.lines.filter((l) => l.msg === 'Lead requested').at(-1)
      assert.equal(handler.requestId, 'req-42')
    })
  })
}
