import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { bumpVersion } from '../lib/version.mjs'

const BIN = join(import.meta.dirname, '..', 'bin', 'vg-release.mjs')

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim()

// Клон с bare-origin: выпуск пушит коммит и тег туда же, куда в проекте.
function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'vg-release-'))
  const origin = join(dir, 'origin.git')
  const work = join(dir, 'work')
  git(dir, 'init', '-q', '--bare', '-b', 'master', origin)
  git(dir, 'clone', '-q', origin, work)
  git(work, 'config', 'user.email', 'test@example.com')
  git(work, 'config', 'user.name', 'test')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(work, path, '..'), { recursive: true })
    writeFileSync(join(work, path), content)
  }
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', '#1: первая задача')
  git(work, 'push', '-q', '-u', 'origin', 'master')
  return { work, origin }
}

function release(cwd, ...args) {
  const entry = join(cwd, '..', 'entry.md')
  writeFileSync(entry, '## [v1.1.0] — 2026-12-01\n\n- Первая задача (#1)')
  return spawnSync('node', [BIN, '--yes', '--entry-file', entry, ...args], { cwd, encoding: 'utf-8' })
}

const pkg = (version) => JSON.stringify({ name: 'app', version }, null, 2) + '\n'

test('версия поднимается по semver', () => {
  assert.equal(bumpVersion('1.2.3', 'patch'), '1.2.4')
  assert.equal(bumpVersion('1.2.3', 'minor'), '1.3.0')
  assert.equal(bumpVersion('1.2.3', 'major'), '2.0.0')
})

test('монорепо: версия, CHANGELOG, коммит и тег сервиса уходят в origin', () => {
  const { work, origin } = repo({
    'apps/frontend/package.json': pkg('1.0.0'),
    'apps/strapi/package.json': pkg('2.0.0'),
  })
  const r = release(work, '--service', 'frontend', '--bump', 'minor')
  assert.equal(r.status, 0, r.stderr + r.stdout)

  assert.equal(JSON.parse(readFileSync(join(work, 'apps/frontend/package.json'))).version, '1.1.0')
  assert.match(readFileSync(join(work, 'apps/frontend/CHANGELOG.md'), 'utf-8'), /^# Changelog\n\n## \[v1\.1\.0\]/)
  assert.equal(git(origin, 'log', '-1', '--format=%s', 'master'), 'release(frontend): v1.1.0')
  assert.equal(git(origin, 'rev-parse', 'frontend/v1.1.0^{commit}'), git(origin, 'rev-parse', 'master'))
  assert.equal(JSON.parse(readFileSync(join(work, 'apps/strapi/package.json'))).version, '2.0.0')
})

test('приложение в корне: тег vX.Y.Z и CHANGELOG в корне', () => {
  const { work, origin } = repo({ 'package.json': pkg('1.0.0') })
  const r = release(work, '--service', '.', '--bump', 'minor')
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.ok(readFileSync(join(work, 'CHANGELOG.md'), 'utf-8').includes('Первая задача (#1)'))
  assert.equal(git(origin, 'log', '-1', '--format=%s', 'master'), 'release: v1.1.0')
  assert.ok(git(origin, 'tag', '-l', 'v1.1.0'))
})

test('--sha: ветка ушла вперёд — ничего не выпускается', () => {
  const { work, origin } = repo({ 'package.json': pkg('1.0.0') })
  const r = release(work, '--service', '.', '--bump', 'patch', '--sha', '0000000')
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /ушёл вперёд/)
  assert.equal(git(origin, 'tag', '-l'), '')
  assert.equal(JSON.parse(readFileSync(join(work, 'package.json'))).version, '1.0.0')
})

test('дерево без ветки на origin/master: выпуск пушит HEAD в master', () => {
  const { work, origin } = repo({ 'package.json': pkg('1.0.0') })
  const tree = join(work, '..', 'release-tree')
  git(work, 'worktree', 'add', '-q', '--detach', tree, 'origin/master')
  const r = release(tree, '--service', '.', '--bump', 'minor')
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(git(origin, 'log', '-1', '--format=%s', 'master'), 'release: v1.1.0')
  assert.equal(JSON.parse(readFileSync(join(work, 'package.json'))).version, '1.0.0')
})

test('чужой коммит на локальной базовой ветке — отказ', () => {
  const { work, origin } = repo({ 'package.json': pkg('1.0.0') })
  writeFileSync(join(work, 'x.txt'), 'x')
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'мимо PR')
  const r = release(work, '--service', '.', '--bump', 'patch')
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /разошёлся/)
  assert.equal(git(origin, 'tag', '-l'), '')
})

const regionsRoot = JSON.stringify({
  private: true,
  vgRelease: { regions: { ru: 'vitgarden.ru', by: 'vitgarden.by' } },
})

test('регионы: выпуск в один регион ставит тег с суффиксом', () => {
  const { work, origin } = repo({ 'package.json': regionsRoot, 'apps/frontend/package.json': pkg('1.0.0') })
  const r = release(work, '--service', 'frontend', '--bump', 'minor', '--region', 'ru')
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(git(origin, 'tag', '-l'), 'frontend/v1.1.0-ru')
  assert.equal(git(origin, 'log', '-1', '--format=%s', 'master'), 'release(frontend): v1.1.0')
})

test('регионы: all ставит тег без суффикса', () => {
  const { work, origin } = repo({ 'package.json': regionsRoot, 'apps/frontend/package.json': pkg('1.0.0') })
  const r = release(work, '--service', 'frontend', '--bump', 'patch', '--region', 'all')
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(git(origin, 'tag', '-l'), 'frontend/v1.0.1')
})

test('регионы: с --yes без --region — отказ', () => {
  const { work, origin } = repo({ 'package.json': regionsRoot, 'apps/frontend/package.json': pkg('1.0.0') })
  const r = release(work, '--service', 'frontend', '--bump', 'patch')
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /нужен и --region/)
  assert.equal(git(origin, 'tag', '-l'), '')
})

test('регионы: долив ставит тег второго региона на тот же релизный коммит без нового коммита', () => {
  const { work, origin } = repo({ 'package.json': regionsRoot, 'apps/frontend/package.json': pkg('1.0.0') })
  assert.equal(release(work, '--service', 'frontend', '--bump', 'minor', '--region', 'ru').status, 0)
  const releaseCommit = git(origin, 'rev-parse', 'master')

  const r = spawnSync('node', [BIN, '--yes', '--redeploy', '--service', 'frontend', '--region', 'by'], {
    cwd: work,
    encoding: 'utf-8',
  })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(git(origin, 'rev-parse', 'frontend/v1.1.0-by^{commit}'), releaseCommit)
  assert.equal(git(origin, 'rev-parse', 'master'), releaseCommit)
})

test('регионы: долив версии, уже выпущенной во все регионы, — отказ', () => {
  const { work, origin } = repo({ 'package.json': regionsRoot, 'apps/frontend/package.json': pkg('1.0.0') })
  assert.equal(release(work, '--service', 'frontend', '--bump', 'minor', '--region', 'all').status, 0)
  const r = spawnSync('node', [BIN, '--yes', '--redeploy', '--service', 'frontend', '--region', 'by'], {
    cwd: work,
    encoding: 'utf-8',
  })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /доливать нечего/)
  assert.equal(git(origin, 'tag', '-l'), 'frontend/v1.1.0')
})

test('регионы: версия, выпущенная в один регион, второй раз новым выпуском не выпускается', () => {
  const { work, origin } = repo({ 'package.json': regionsRoot, 'apps/frontend/package.json': pkg('1.0.0') })
  git(work, 'tag', 'frontend/v1.0.1-ru')
  git(work, 'push', '-q', 'origin', 'frontend/v1.0.1-ru')
  const r = release(work, '--service', 'frontend', '--bump', 'patch', '--region', 'by')
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /уже выпускалась/)
  assert.equal(git(origin, 'tag', '-l'), 'frontend/v1.0.1-ru')
})

test('без объявленных регионов --region — отказ', () => {
  const { work } = repo({ 'package.json': pkg('1.0.0') })
  const r = release(work, '--service', '.', '--bump', 'patch', '--region', 'ru')
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /не объявил регионы/)
})
