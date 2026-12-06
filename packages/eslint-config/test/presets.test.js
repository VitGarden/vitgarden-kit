import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ESLint } from 'eslint'

import next from '../src/next.js'
import node from '../src/node.js'

async function lint(config, code, filePath) {
  const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: config, cwd: import.meta.dirname })
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages.map((m) => m.ruleId)
}

const unsorted = `import { b } from './b'\nimport fs from 'node:fs'\nimport x from '@scope/pkg'\nimport y from '@/y'\n\nexport const z = [fs, x, y, b]\n`
const sorted = `import fs from 'node:fs'\n\nimport x from '@scope/pkg'\n\nimport y from '@/y'\n\nimport { b } from './b'\n\nexport const z = [fs, x, y, b]\n`

for (const [name, config, file] of [
  ['node', node, 'src/a.ts'],
  ['next', next, 'src/a.tsx'],
]) {
  test(`${name}: чистый код проходит`, async () => {
    assert.deepEqual(await lint(config, sorted, file), [])
  })

  test(`${name}: группы импортов`, async () => {
    assert.deepEqual(await lint(config, unsorted, file), ['simple-import-sort/imports'])
  })

  test(`${name}: точка с запятой, any и пустая строка после импортов`, async () => {
    const code = `import fs from 'node:fs'\nexport const a: any = fs;\n`
    const rules = await lint(config, code, file)
    for (const rule of ['semi', '@typescript-eslint/no-explicit-any', /newline-after-import$/]) {
      assert.ok(
        rules.some((r) => (rule instanceof RegExp ? rule.test(r) : r === rule)),
        `нет ${rule} в ${rules}`
      )
    }
  })
}

test('node: глобальные переменные Node в .mjs не считаются неопределёнными', async () => {
  const code = `export const argv = process.argv\n`
  assert.deepEqual(await lint(node, code, 'bin/cli.mjs'), [])
})

test('node: многострочный тернарный оператор в форме Prettier проходит indent', async () => {
  const code = `export async function f(chosen: string[], q: (x: unknown) => Promise<unknown[]>) {
  const targets = chosen.length
    ? ((await q({
        where: { id: 1 },
      })) as string[])
    : []
  return targets
}
`
  assert.deepEqual(await lint(node, code, 'src/a.ts'), [])
})

test('node: поле класса с декоратором проходит indent', async () => {
  const code = `function IsString(): PropertyDecorator {
  return () => undefined
}

export class Body {
  @IsString()
  firstName: string

  @IsString()
  @IsString()
  lastName: string
}
`
  assert.deepEqual(await lint(node, code, 'src/a.ts'), [])
})

test('node: объект-аргумент вызова в ветке тернарного оператора в форме Prettier проходит indent', async () => {
  const code = `export function f(body: string) {
  return body.includes('x')
    ? new Response('text', {
        status: 200,
      })
    : null
}
`
  assert.deepEqual(await lint(node, code, 'src/a.ts'), [])
})

test('node: встроенный модуль в import type стоит в первой группе', async () => {
  const code = `import type { Server } from 'http'\n\nimport express from 'express'\n\nexport const x: [Server | null, unknown] = [null, express]\n`
  assert.deepEqual(await lint(node, code, 'src/a.ts'), [])
})

test('next: вложенные JSX-фрагменты не роняют indent', async () => {
  const code = `export function A() {\n  return (\n    <>\n      <>\n        <div />\n      </>\n    </>\n  )\n}\n`
  assert.deepEqual(await lint(next, code, 'src/a.tsx'), [])
})

const LOG_HEADER = `declare const log: any
declare const logger: any
declare const leadId: number
declare const phone: string
declare const err: Error

`
const LOG_BAD = [
  ['шаблон с выражением', 'log.info(`Lead ${leadId} saved`)'],
  ['конкатенация', "logger.error({ leadId }, 'Lead failed for ' + phone)"],
  ['спецификатор %s', "log.info('Lead %s saved', leadId)"],
  ['спецификатор %d', "log.info({ leadId }, 'took %d ms', 5)"],
  ['спецификатор %j', "log.warn('data %j', { leadId })"],
  ['спецификатор %o', "log.debug('data %o', { leadId })"],
  ['переменная первым строковым аргументом', 'log.info(phone)'],
  ['переменная вторым аргументом после полей', 'log.info({ leadId }, phone)'],
  [
    'this.logger.warn с шаблоном',
    'export class A {\n  constructor(private logger: { warn(m: string): void }) {}\n  f() {\n    this.logger.warn(`Lead ${leadId}`)\n  }\n}',
  ],
  ['логгер из child()', "const l = log.child({ leadId })\nl.info('Lead ' + phone)"],
  ['child() в цепочке', 'log.child({ leadId }).info(`Lead ${phone}`)'],
  ['приведение типа', 'log.info(phone as string)'],
  ['non-null', 'log.info({ leadId }, phone!)'],
  ['await', 'log.info({ leadId }, await Promise.resolve(phone))'],
  ['optional chaining', 'log.info({ leadId }, err?.message)'],
  ['тегированный шаблон', 'log.info(String.raw`Lead ${phone}`)'],
  ['msg в объекте полей', 'log.info({ leadId, msg: `Lead ${phone}` })'],
]
const LOG_GOOD = [
  ['поля и литерал', "log.info({ leadId }, 'Lead saved')"],
  ['только литерал', "logger.warn('Cache miss')"],
  ['шаблон без выражений', 'log.info(`Lead saved`)'],
  ['%% — не спецификатор', "log.info({ leadId }, '100%% done')"],
  ['ошибка первым аргументом', 'log.error(err)'],
  ['ошибка и сообщение', "log.error(err, 'Lead not sent')"],
  ['console не задевается', 'console.log(`Lead ${leadId}`, phone)'],
  ['msg-литерал в объекте полей', "log.info({ leadId, msg: 'Lead saved' })"],
  ['логгер из child() с литералом', "const l = log.child({ leadId })\nl.info({ phone }, 'Lead saved')"],
]

for (const [name, config, file] of [
  ['node', node, 'src/a.ts'],
  ['next', next, 'src/a.tsx'],
]) {
  for (const [label, code] of LOG_BAD) {
    test(`AC-27 ${name}: ${label} — ошибка линта`, async () => {
      const rules = await lint(config, `${LOG_HEADER}${code}\n`, file)
      assert.ok(rules.includes('vitgarden/log-message'), `нет vitgarden/log-message в ${rules}`)
    })
  }

  for (const [label, code] of LOG_GOOD) {
    test(`AC-27 ${name}: ${label} — проходит`, async () => {
      const rules = await lint(config, `${LOG_HEADER}${code}\n`, file)
      assert.equal(rules.includes('vitgarden/log-message'), false, `${rules}`)
    })
  }
}
