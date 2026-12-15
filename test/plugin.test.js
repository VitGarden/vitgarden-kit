import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { parse } from 'yaml'

import {
  commandProblems,
  COMMANDS,
  dictionaryProblems,
  frontmatter,
  marketplaceProblems,
  PLUGIN,
  read,
  readJson,
  ROOT,
  skillNames,
  skillProblems,
  texts,
} from './helpers.js'

// Копия плагина, которую можно сломать.
function copy(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vg-plugin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const path of ['.agents', '.claude-plugin', '.github', 'plugins', 'test', 'package.json']) {
    cpSync(join(ROOT, path), join(dir, path), { recursive: true })
  }
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'))
  return dir
}

function edit(root, path, change) {
  const file = join(root, path)
  const before = readFileSync(file, 'utf-8')
  const after = change(before)
  assert.notEqual(after, before, `правка ${path} ничего не изменила`)
  writeFileSync(file, after)
}

const skill = (name) => `${PLUGIN}/skills/${name}/SKILL.md`

test('marketplace Codex ведёт на плагин с тем же именем и версией', (t) => {
  assert.deepEqual(marketplaceProblems(ROOT), [])
  const { policy, category, source } = readJson(ROOT, '.agents/plugins/marketplace.json').plugins[0]
  assert.equal(source.source, 'local')
  assert.ok(policy.installation === 'AVAILABLE' && policy.authentication && category)

  const broken = copy(t)
  edit(broken, `${PLUGIN}/plugin.json`, (s) => s.replace(/"version": "[^"]+"/, '"version": "0.0.1"'))
  assert.match(marketplaceProblems(broken).join(), /version: Codex 0\.0\.1/)
})

test('у каждого скилла строгая шапка, а ссылки ведут на скиллы и роли', () => {
  assert.deepEqual(skillProblems(ROOT), [])
  for (const name of COMMANDS) assert.ok(skillNames(ROOT).includes(name), name)
})

test('двоеточие в описании без кавычек — ошибка шапки, в кавычках — нет', (t) => {
  const root = copy(t)
  const describe = (value) =>
    edit(root, skill('vg-verify'), (s) => s.replace(/^description: .*$/m, `description: ${value}`))
  describe('Проверки VitGarden: формат и линт')
  assert.match(skillProblems(root).join(), /^vg-verify: /)
  describe("'Проверки VitGarden: формат и линт'")
  assert.deepEqual(skillProblems(root), [])
})

test('ссылка на несуществующий скилл — ошибка', (t) => {
  const root = copy(t)
  edit(root, skill('vg-verify'), (s) => `${s}\nСкилл \`vitgarden:vg-nowhere\`.\n`)
  assert.deepEqual(skillProblems(root), ['skills/vg-verify/SKILL.md: ссылка на несуществующий vitgarden:vg-nowhere'])
})

for (const name of COMMANDS) {
  test(`${name} запускается только по явному вызову в обоих инструментах`, () => {
    assert.equal(frontmatter(read(ROOT, skill(name)))['disable-model-invocation'], true)
    const codex = parse(read(ROOT, PLUGIN, 'skills', name, 'agents/openai.yaml'))
    assert.equal(codex.policy.allow_implicit_invocation, false)
  })
}

test('в Claude Code прежние имена плагина, marketplace, путь и команды', (t) => {
  const marketplace = readJson(ROOT, '.claude-plugin/marketplace.json')
  assert.equal(marketplace.name, 'vitgarden')
  const [entry] = marketplace.plugins
  assert.equal(entry.name, 'vitgarden')
  assert.equal(entry.source, './plugins/vitgarden')
  assert.equal(readJson(ROOT, entry.source, '.claude-plugin/plugin.json').name, 'vitgarden')
  assert.deepEqual(commandProblems(ROOT), [])

  const root = copy(t)
  mkdirSync(join(root, PLUGIN, 'commands'), { recursive: true })
  cpSync(join(root, skill('vg-issue-plan')), join(root, PLUGIN, 'commands/vg-issue-plan.md'))
  assert.deepEqual(commandProblems(root), ['vg-issue-plan: объявлена 2 раз'])
})

test('у каждого механизма Claude Code есть замена в словаре Codex', () => {
  assert.deepEqual(dictionaryProblems(ROOT), [])
})

for (const [group, mechanism, file] of [
  ['вопросы', 'AskUserQuestion', skill('vg-interview')],
  ['plan mode', 'ExitPlanMode', skill('vg-issue-plan')],
  ['дерево', 'EnterWorktree', skill('vg-worktree')],
  ['агенты', 'subagent_type', skill('vg-issue-develop')],
  ['встроенные ревью', '/security-review', skill('vg-consolidate')],
  ['GitHub MCP', 'mcp__github__sub_issue_write', skill('vg-decompose')],
  ['аргументы', '$ARGUMENTS', skill('vg-issue-create')],
]) {
  test(`механизм без замены в словаре — ошибка: ${group}`, (t) => {
    const root = copy(t)
    assert.ok(read(root, file).includes(mechanism))
    edit(root, `${PLUGIN}/references/codex.md`, (s) =>
      s
        .split('\n')
        .filter((line) => !(line.startsWith('| ') && line.split('|')[1].includes(mechanism)))
        .join('\n')
    )
    assert.ok(dictionaryProblems(root).some((problem) => problem.endsWith(`в словаре нет ${mechanism}`)))
  })
}

test('скилл с механизмом Claude Code без ссылки на словарь — ошибка', (t) => {
  const root = copy(t)
  edit(root, skill('vg-interview'), (s) => s.replace('references/codex.md', 'references/nowhere.md'))
  assert.deepEqual(dictionaryProblems(root), ['skills/vg-interview/SKILL.md: нет ссылки на словарь'])
})

test('маркеры, трейлеры, ветка и путь дерева прежние, словарь их не переопределяет', () => {
  const all = texts(ROOT)
  const file = (path) => all.find((item) => item.path === path).text
  const develop = file('skills/vg-issue-develop/SKILL.md')
  const worktree = file('skills/vg-worktree/SKILL.md')
  const commit = file('skills/vg-commit/SKILL.md')

  const markers = new Set(
    all.flatMap(({ text }) => [...text.matchAll(/<!-- (vg-[a-z]+):/g)].map(([, marker]) => marker))
  )
  assert.deepEqual([...markers].sort(), ['vg-acceptance', 'vg-brief', 'vg-placeholder'])
  assert.ok(file('skills/vg-acceptance/SKILL.md').includes('startswith("<!-- vg-acceptance:<N> -->")'))
  assert.ok(file('skills/vg-acceptance/references/comment.md').includes('<!-- vg-acceptance:457 -->'))
  for (const text of [develop, file('skills/vg-consolidate/SKILL.md')]) {
    assert.ok(text.includes('<!-- vg-brief:<N> -->'))
    assert.ok(text.includes('<!-- vg-placeholder:<N> -->'))
  }

  assert.ok(develop.includes('%(trailers:key=Work-Status,valueonly)'))
  for (const text of [commit, file('agents/vg-executor.md')]) {
    assert.ok(text.includes('Work-Status: done') && text.includes('Work-Status: blocked'))
    assert.ok(text.includes('Covers AC-n: <файл>#<имя теста>'))
  }

  assert.ok(worktree.includes('`<path>` = `<ROOT>/.claude/worktrees/<N>`'))
  assert.ok(worktree.includes('git worktree add --no-track -b <N> <path> origin/master'))

  const dictionary = read(ROOT, PLUGIN, 'references/codex.md')
  assert.doesNotMatch(dictionary, /<!-- vg-|Work-Status|Covers AC|worktrees\/|git worktree add|git branch|checkout -b/)
})

// Прогоняет `pnpm test` копии; pnpm подменён, чтобы видеть вызов тестов пакетов, не запуская их.
function runTestScript(root) {
  const bin = join(root, 'bin')
  const calls = join(root, 'pnpm-calls')
  mkdirSync(bin, { recursive: true })
  writeFileSync(calls, '')
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\necho "$@" >> '${calls}'\n`, { mode: 0o755 })
  const env = { ...process.env, VG_NESTED: '1', PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH}` }
  // Иначе вложенный node --test считает себя частью внешнего и ничего не запускает.
  delete env.NODE_TEST_CONTEXT
  const { status, stdout } = spawnSync('sh', ['-c', readJson(root, 'package.json').scripts.test], {
    cwd: root,
    env,
    encoding: 'utf-8',
  })
  return { status, stdout, calls: readFileSync(calls, 'utf-8').trim() }
}

test('pnpm test в CI проходит и тесты плагина, и тесты пакетов', { skip: Boolean(process.env.VG_NESTED) }, (t) => {
  const { on, jobs } = parse(read(ROOT, '.github/workflows/pull-request.yml'))
  assert.ok(on.pull_request.types.includes('ready_for_review'))
  assert.ok(jobs.checks.steps.some(({ run }) => run === 'pnpm test'))

  const root = copy(t)
  const healthy = runTestScript(root)
  assert.equal(healthy.status, 0, healthy.stdout)
  assert.equal(healthy.calls, '-r test')

  edit(root, `${PLUGIN}/plugin.json`, (s) => s.replace(/"version": "[^"]+"/, '"version": "0.0.1"'))
  assert.notEqual(runTestScript(root).status, 0)
})
