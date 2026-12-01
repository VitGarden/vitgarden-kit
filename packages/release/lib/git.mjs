import { execFileSync } from 'node:child_process'

import { DIM, NC } from './colors.mjs'

export function git(args, root) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf-8' }).trim()
}

export function run(args, root) {
  console.log(`${DIM}> git ${args.join(' ')}${NC}`)
  execFileSync('git', args, { cwd: root, stdio: 'inherit' })
}

export function getRoot(cwd) {
  return git(['rev-parse', '--show-toplevel'], cwd)
}

// Ветка, на которую смотрит origin/HEAD; без него — master.
export function getBaseBranch(root) {
  try {
    return git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], root).replace(/^origin\//, '')
  } catch {
    return 'master'
  }
}

export function getCurrentBranch(root) {
  return git(['rev-parse', '--abbrev-ref', 'HEAD'], root)
}

export function hasTrackedChanges(root) {
  return git(['status', '--porcelain', '--untracked-files=no'], root) !== ''
}

// Отстающая базовая ветка догоняет origin; со своими коммитами — отказ: они уехали бы
// в неё вместе с релизным, минуя PR.
export function syncWithOrigin(branch, root) {
  run(['fetch', '--quiet', '--tags', '--force', 'origin', branch], root)
  const [ahead, behind] = git(['rev-list', '--left-right', '--count', `${branch}...origin/${branch}`], root)
    .split(/\s+/)
    .map(Number)
  if (ahead > 0) return { ok: false, ahead, behind }
  if (behind > 0) run(['merge', '--ff-only', `origin/${branch}`], root)
  return { ok: true }
}

// Отдельное дерево выпуска стоит на origin/<ветка> без ветки: сама ветка обычно занята
// основным чекаутом. Тогда сверка — HEAD ровно на origin/<ветка>.
export function syncDetached(branch, root) {
  run(['fetch', '--quiet', '--tags', '--force', 'origin', branch], root)
  return git(['rev-parse', 'HEAD'], root) === git(['rev-parse', `origin/${branch}`], root)
}

export function headSha(root) {
  return git(['rev-parse', 'HEAD'], root)
}

export function commitRelease(files, message, root) {
  run(['add', ...files], root)
  run(['commit', '-m', message], root)
}

// --atomic: коммит без тега или тег без коммита на origin не остаются.
export function tagAndPush(branch, tag, root) {
  run(['tag', tag], root)
  run(['push', '--atomic', 'origin', `HEAD:refs/heads/${branch}`, tag], root)
}

// Долив версии в регион: только новый тег на уже выпущенный коммит, без коммита в ветку.
export function tagCommitAndPush(tag, commit, root) {
  run(['tag', tag, commit], root)
  run(['push', 'origin', tag], root)
}

export function tagCommit(tag, root) {
  return git(['rev-list', '-n', '1', tag], root)
}
