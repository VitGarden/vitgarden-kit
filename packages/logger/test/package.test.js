'use strict'

const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { cpSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')

const { PACKAGE } = require('./helpers')

const ENTRIES = {
  '@vitgarden-dev/logger': [
    'createLogger',
    'logUnmasked',
    'httpLoggerOptions',
    'serializeErr',
    'maskEmail',
    'maskPhone',
    'maskName',
    'scrub',
  ],
  '@vitgarden-dev/logger/nest': ['nestLoggerParams'],
  '@vitgarden-dev/logger/strapi': ['strapiLoggerConfig'],
  '@vitgarden-dev/logger/next': ['register', 'onRequestError'],
}

// Потребитель со своим node_modules, куда пакет «установлен» ссылкой — как после pnpm add.
function consumer() {
  const dir = mkdtempSync(join(tmpdir(), 'vg-logger-'))
  mkdirSync(join(dir, 'node_modules', '@vitgarden-dev'), { recursive: true })
  symlinkSync(PACKAGE, join(dir, 'node_modules', '@vitgarden-dev', 'logger'), 'dir')
  return dir
}

const node = (cwd, args) => spawnSync(process.execPath, args, { cwd, encoding: 'utf-8' })

test('AC-9: require корня и подпутей', () => {
  const dir = consumer()
  const script = Object.entries(ENTRIES)
    .map(([id, names]) =>
      names.map((n) => `if (typeof require('${id}').${n} !== 'function') throw new Error('${id} ${n}')`).join('\n')
    )
    .join('\n')
  const run = node(dir, ['-e', script])
  assert.equal(run.status, 0, run.stderr)
})

test('AC-9: import корня и подпутей', () => {
  const dir = consumer()
  const script = Object.entries(ENTRIES)
    .map(
      ([id, names], i) =>
        `import { ${names.map((n) => `${n} as m${i}_${n}`).join(', ')} } from '${id}'\n` +
        names.map((n) => `if (typeof m${i}_${n} !== 'function') throw new Error('${id} ${n}')`).join('\n')
    )
    .join('\n')
  const run = node(dir, ['--input-type=module', '-e', script])
  assert.equal(run.status, 0, run.stderr)
})

const TSC = require.resolve('typescript/bin/tsc')

function typecheck(compilerOptions, files) {
  const dir = consumer()
  for (const file of files) cpSync(join(__dirname, 'fixtures', 'types', 'usage.ts'), join(dir, file))
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        // Проверяем и наши .d.ts, а не только то, что они находятся.
        skipLibCheck: false,
        // Его требуют типы самого pino.
        esModuleInterop: true,
        target: 'es2022',
        lib: ['es2022'],
        types: ['node'],
        typeRoots: [join(PACKAGE, 'node_modules', '@types')],
        ...compilerOptions,
      },
      files,
    })
  )
  try {
    execFileSync(process.execPath, [TSC, '-p', dir], { encoding: 'utf-8' })
  } catch (err) {
    assert.fail(err.stdout || err.message)
  }
}

test('AC-9: типы находятся при moduleResolution node10, включая /strapi', () => {
  typecheck({ module: 'commonjs', moduleResolution: 'node10' }, ['usage.ts'])
})

test('AC-9: типы находятся при moduleResolution nodenext — из CommonJS и из ESM', () => {
  typecheck({ module: 'nodenext', moduleResolution: 'nodenext' }, ['usage.ts', 'usage.mts'])
})

test('AC-9: .d.ts разбираются TypeScript 4.9 — без синтаксиса TS 5', () => {
  const ts4 = require('typescript-4')
  assert.match(ts4.version, /^4\.9\./)
  const src = join(PACKAGE, 'src')
  const files = readdirSync(src)
    .filter((f) => f.endsWith('.d.ts'))
    .map((f) => join(src, f))
  assert.equal(files.length, 4)
  const program = ts4.createProgram(files, { noResolve: true, types: [], noEmit: true })
  const errors = program.getSyntacticDiagnostics().map((d) => ts4.flattenDiagnosticMessageText(d.messageText, '\n'))
  assert.deepEqual(errors, [])
})
