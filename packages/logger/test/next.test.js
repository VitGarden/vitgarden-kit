'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')

const { runNode } = require('./helpers')

// Сервер Next — это http.Server Node: строки запросов приходят через diagnostics_channel,
// поэтому достаточно http.createServer в процессе, где вызван register().
function nextServer(body, { runtime = 'nodejs', registerTimes = 1, options = {} } = {}) {
  return runNode(
    `
    const http = require('node:http')
    const { register, onRequestError } = require('@vitgarden-dev/logger/next')
    for (let i = 0; i < ${registerTimes}; i++) register(${JSON.stringify(options)})
    const server = http.createServer((req, res) => res.end('ok'))
    const get = async (path) => {
      const { port } = server.address()
      await (await fetch('http://127.0.0.1:' + port + path)).text()
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    server.listen(0, '127.0.0.1', async () => {
      ${body}
      server.close()
    })
  `,
    { NEXT_RUNTIME: runtime }
  )
}

test('AC-11: строка на входящий запрос без query, без /_next/static, console.error(Error) — JSON с err', () => {
  const run = nextServer(`
    await get('/ru/page?utm=x')
    await get('/_next/static/chunk.js')
    console.error(new Error('boom'))
  `)
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout.includes('utm'), false)
  const lines = run.lines()

  const requests = lines.filter((l) => l.method)
  assert.equal(requests.length, 1)
  assert.deepEqual(
    { ...requests[0], time: undefined, durationMs: typeof requests[0].durationMs },
    {
      time: undefined,
      level: 'info',
      context: 'next',
      method: 'GET',
      path: '/ru/page',
      status: 200,
      durationMs: 'number',
      msg: 'Request completed',
    }
  )

  const errors = lines.filter((l) => l.level === 'error')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].msg, 'boom')
  assert.match(errors[0].err.stack, /^Error: boom\n\s+at /)
})

test('AC-11: NEXT_RUNTIME=edge — register ничего не делает', () => {
  const run = nextServer(
    `
    await get('/ru/page')
    console.log('plain text')
  `,
    { runtime: 'edge' }
  )
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout, 'plain text\n')
})

test('AC-11: console.warn — уровень warn', () => {
  const [line] = nextServer(`console.warn('Image optimization skipped')`).lines()
  assert.equal(line.level, 'warn')
  assert.equal(line.msg, 'Image optimization skipped')
})

test('AC-11: onRequestError — error с path и method', () => {
  const [line] = nextServer(`
    onRequestError(
      new Error('Render failed'),
      { path: '/ru/page?utm=x', method: 'POST', headers: { cookie: 'sid=s3cr3t' } },
      { routerKind: 'App Router', routePath: '/[locale]/page', routeType: 'render' },
    )
  `).lines()
  assert.equal(line.level, 'error')
  assert.equal(line.method, 'POST')
  assert.equal(line.path, '/ru/page')
  assert.equal(line.routePath, '/[locale]/page')
  assert.equal(line.err.message, 'Render failed')
  assert.equal(JSON.stringify(line).includes('s3cr3t'), false)
})

const ROUTER_STATE_ERROR = 'The router state header was sent but could not be parsed.'

test('#28: console.error с ошибкой битого router state header — warn, обычная ошибка — error', () => {
  const lines = nextServer(`
    console.error(' ⨯', new Error('${ROUTER_STATE_ERROR}'))
    console.error(' ⨯', new Error('Render failed'))
  `).lines()
  assert.deepEqual(
    lines.map((l) => [l.level, l.msg, l.err.message]),
    [
      ['warn', ' ⨯', ROUTER_STATE_ERROR],
      ['error', ' ⨯', 'Render failed'],
    ]
  )
})

test('#28: onRequestError с ошибкой битого router state header — одна строка warn', () => {
  const lines = nextServer(`
    onRequestError(
      new Error('${ROUTER_STATE_ERROR}'),
      { path: '/ru/page', method: 'GET', headers: {} },
      { routerKind: 'App Router', routePath: '/[locale]/page', routeType: 'render' },
    )
  `).lines()
  assert.equal(lines.length, 1)
  assert.equal(lines[0].level, 'warn')
  assert.equal(lines[0].msg, 'Request failed')
  assert.equal(lines[0].err.message, ROUTER_STATE_ERROR)
  assert.equal(lines[0].routeType, 'render')
})

test('AC-11: повторный register не дублирует строки', () => {
  const lines = nextServer(
    `
    await get('/ru/page')
    console.info('Ready')
  `,
    { registerTimes: 3 }
  ).lines()
  assert.equal(lines.filter((l) => l.path === '/ru/page').length, 1)
  assert.equal(lines.filter((l) => l.msg === 'Ready').length, 1)
})

test('AC-30: register() принимает level и mask', () => {
  const run = nextServer(
    `
    await get('/ru/page?email=a@b.by')
    console.info('Skipped at warn')
    console.warn('Lead bounced', { email: 'ivan.petrov@gmail.com', token: 'abc' })
  `,
    { options: { level: 'warn', mask: { email: ['args[*].email'], redact: ['args[*].token'] } } }
  )
  assert.equal(run.status, 0, run.stderr)
  const lines = run.lines()
  assert.deepEqual(
    lines.map((l) => l.msg),
    ['Lead bounced']
  )
  assert.deepEqual(lines[0].args, [{ email: 'i***@gmail.com', token: '[REDACTED]' }])
})

test('AC-30: строка запроса с mask и level — по-прежнему без query', () => {
  const run = nextServer(`await get('/ru/page?email=a@b.by')`, {
    options: { level: 'debug', mask: { email: ['email'] } },
  })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout.includes('a@b.by'), false)
  const [line] = run.lines().filter((l) => l.method)
  assert.deepEqual(Object.keys(line).sort(), [
    'context',
    'durationMs',
    'level',
    'method',
    'msg',
    'path',
    'status',
    'time',
  ])
  assert.equal(line.path, '/ru/page')
})
