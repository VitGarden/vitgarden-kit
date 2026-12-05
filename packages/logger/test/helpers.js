'use strict'

const { spawnSync } = require('node:child_process')
const { join } = require('node:path')

const PACKAGE = join(__dirname, '..')

// Приёмник для опции destination: копит строки, как их получил бы stdout.
function capture() {
  const chunks = []
  return {
    write: (chunk) => chunks.push(chunk),
    get text() {
      return chunks.join('')
    },
    get lines() {
      return parseLines(chunks.join(''))
    },
  }
}

function parseLines(text) {
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line))
}

// Скрипт в отдельном процессе: stdout — настоящий, как у сервиса в контейнере.
function runNode(script, env = {}) {
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: PACKAGE,
    encoding: 'utf-8',
    env: { ...process.env, LOG_LEVEL: '', ...env },
  })
  return { ...result, lines: () => parseLines(result.stdout) }
}

function withEnv(env, fn) {
  const saved = {}
  for (const key of Object.keys(env)) {
    saved[key] = process.env[key]
    if (env[key] === undefined) delete process.env[key]
    else process.env[key] = env[key]
  }
  try {
    return fn()
  } finally {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
}

module.exports = { PACKAGE, capture, parseLines, runNode, withEnv }
