#!/usr/bin/env node
// Песочница Codex по умолчанию закрывает сеть и запись в .git, а команды коммитят, пушат
// и создают деревья. Проверяем до начала работы, чтобы она не оборвалась на середине.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const TIMEOUT_MS = 30_000

function run(command, ...args) {
  const result = spawnSync(command, args, {
    encoding: 'utf-8',
    timeout: TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
  })
  const reason = result.error?.code === 'ETIMEDOUT' ? 'нет ответа за 30 секунд' : result.stderr?.trim()
  return {
    ok: result.status === 0,
    missing: result.error?.code === 'ENOENT',
    out: result.stdout?.trim() ?? '',
    reason: reason || result.error?.message || `код ${result.status}`,
  }
}

function writeError(dir) {
  try {
    rmdirSync(mkdtempSync(join(dir, 'vg-access-')))
    return null
  } catch (error) {
    return error.code ?? error.message
  }
}

function nearestExisting(dir) {
  return existsSync(dir) ? dir : nearestExisting(dirname(dir))
}

const sandboxConfig = (root) => `Что включить в ~/.codex/config.toml (затем перезапусти Codex):

default_permissions = "vitgarden"

[permissions.vitgarden]
extends = ":workspace"

[permissions.vitgarden.workspace_roots]
${JSON.stringify(root)} = true

[permissions.vitgarden.filesystem.":workspace_roots"]
".git" = "write"

[permissions.vitgarden.network]
enabled = true

Профиль не сочетается со старыми настройками: убери sandbox_mode и [sandbox_workspace_write].`

const gitDirs = run('git', 'rev-parse', '--path-format=absolute', '--git-common-dir', '--git-dir')
if (!gitDirs.ok) {
  console.error(`Нет доступа: это не git-репозиторий или git не запускается — ${gitDirs.reason}`)
  console.error('Запусти команду из репозитория проекта.')
  process.exit(1)
}

const root = run('git', 'worktree', 'list', '--porcelain')
  .out.split('\n')[0]
  .replace(/^worktree /, '')
const problems = []
let sandbox = false

const writable = new Set([...gitDirs.out.split('\n'), nearestExisting(join(root, '.claude', 'worktrees'))])
for (const dir of writable) {
  const error = writeError(dir)
  if (!error) continue
  sandbox = true
  problems.push(`запись в ${dir} — ${error}. Нужна для коммитов и рабочих деревьев.`)
}

const origin = run('git', 'ls-remote', 'origin', 'HEAD')
if (!origin.ok) {
  sandbox = true
  problems.push(
    `доступ к origin — ${origin.reason}\n  Не проходит и в обычном терминале — дело не в песочнице: проверь адрес origin и права на репозиторий.`
  )
}

const token = run('gh', 'auth', 'token')
if (token.missing) {
  problems.push('GitHub CLI — команда gh не найдена. Поставь её: https://cli.github.com, затем `gh auth login`.')
} else if (!token.ok) {
  problems.push(`вход в GitHub CLI — ${token.reason}\n  Выполни \`gh auth login\` в обычном терминале.`)
} else {
  const repo = run('gh', 'repo', 'view', '--json', 'nameWithOwner')
  if (!repo.ok) {
    sandbox = true
    problems.push(
      `доступ к репозиторию через GitHub API — ${repo.reason}\n  Не проходит и в обычном терминале — проверь \`gh auth status\` и права этой учётной записи.`
    )
  }
}

if (problems.length > 0) {
  console.error('Нет доступа, без которого команда не начинает работу:\n')
  for (const problem of problems) console.error(`- ${problem}`)
  if (sandbox) console.error(`\n${sandboxConfig(root)}`)
  process.exit(1)
}

console.log('Доступ есть: запись в .git, чтение origin, вход в GitHub. Право на пуш не проверялось.')
