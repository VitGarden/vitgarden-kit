import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { COMMANDS, PLUGIN, read, ROOT } from './helpers.js'

const SCRIPT = join(ROOT, PLUGIN, 'scripts/check-access.mjs')

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim()

const GH = {
  ok: 'exit 0',
  loggedOut: 'echo "no oauth token found for github.com" >&2; exit 1',
  offline: '[ "$1" = auth ] && exit 0; echo "error connecting to api.github.com" >&2; exit 1',
}

// Клон с bare-origin и подменённый gh: сеть и вход управляются тестом.
function setup(t, gh = GH.ok) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vg-access-test-')))
  const origin = join(dir, 'origin.git')
  const work = join(dir, 'work')
  const bin = join(dir, 'bin')
  t.after(() => {
    chmodSync(join(work, '.git'), 0o755)
    rmSync(dir, { recursive: true, force: true })
  })
  git(dir, 'init', '-q', '--bare', '-b', 'master', origin)
  git(dir, 'clone', '-q', origin, work)
  git(work, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', '#1: начало')
  git(work, 'push', '-q', '-u', 'origin', 'master')
  mkdirSync(bin)
  symlinkSync(execFileSync('which', ['git'], { encoding: 'utf-8' }).trim(), join(bin, 'git'))
  if (gh) writeFileSync(join(bin, 'gh'), `#!/bin/sh\n${gh}\n`, { mode: 0o755 })
  return { work, origin, bin }
}

// Запускает проверку и убеждается, что в репозитории после неё ничего не прибавилось.
function check({ work, bin }, cwd = work) {
  const files = () => readdirSync(work, { recursive: true }).sort()
  const before = files()
  const result = spawnSync(process.execPath, [SCRIPT], {
    cwd,
    env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
    encoding: 'utf-8',
  })
  assert.deepEqual(files(), before, 'проверка оставила следы')
  return result
}

function assertSandboxHint(stderr, work) {
  assert.ok(stderr.includes('~/.codex/config.toml'))
  assert.ok(stderr.includes(`[permissions.vitgarden.workspace_roots]\n"${work}" = true`))
  assert.ok(stderr.includes('".git" = "write"'))
  assert.ok(stderr.includes('[permissions.vitgarden.network]\nenabled = true'))
}

test('доступ есть — успех', (t) => {
  const { status, stderr } = check(setup(t))
  assert.equal(status, 0, stderr)
})

test('нельзя писать в .git — ошибка с настройкой', (t) => {
  const repo = setup(t)
  chmodSync(join(repo.work, '.git'), 0o555)
  const { status, stderr } = check(repo)
  assert.equal(status, 1)
  assert.ok(stderr.includes(`запись в ${join(repo.work, '.git')}`))
  assertSandboxHint(stderr, repo.work)
})

test('из дерева проверяется .git основного чекаута', (t) => {
  const repo = setup(t)
  const tree = join(repo.work, '.claude/worktrees/1')
  git(repo.work, 'worktree', 'add', '-q', '-b', '1', tree)
  assert.equal(check(repo, tree).status, 0)

  chmodSync(join(repo.work, '.git'), 0o555)
  const { status, stderr } = check(repo, tree)
  assert.equal(status, 1)
  assert.ok(stderr.includes(`запись в ${join(repo.work, '.git')}`))
  assertSandboxHint(stderr, repo.work)
})

test('origin недоступен — ошибка с настройкой сети', (t) => {
  const repo = setup(t)
  rmSync(repo.origin, { recursive: true })
  const { status, stderr } = check(repo)
  assert.equal(status, 1)
  assert.match(stderr, /доступ к origin/)
  assertSandboxHint(stderr, repo.work)
})

test('GitHub API недоступен — ошибка с настройкой сети', (t) => {
  const repo = setup(t, GH.offline)
  const { status, stderr } = check(repo)
  assert.equal(status, 1)
  assert.match(stderr, /GitHub API — error connecting/)
  assertSandboxHint(stderr, repo.work)
})

test('gh без входа — ошибка с командой входа, песочница ни при чём', (t) => {
  const { status, stderr } = check(setup(t, GH.loggedOut))
  assert.equal(status, 1)
  assert.match(stderr, /gh auth login/)
  assert.doesNotMatch(stderr, /config\.toml/)
})

test('каждая команда проверяет доступ до первого шага', () => {
  for (const name of COMMANDS) {
    const text = read(ROOT, PLUGIN, 'skills', name, 'SKILL.md')
    const at = text.indexOf('scripts/check-access.mjs')
    assert.ok(at > 0 && at < text.indexOf('\n## '), name)
    assert.match(text.slice(at, at + 200), /остановись/, name)
  }
})
