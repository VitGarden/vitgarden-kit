import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git } from './git.mjs'

export function getLastTag(service, root) {
  return git(['tag', '-l', `${service.tagPrefix}*`, '--sort=-version:refname'], root).split('\n')[0] || ''
}

export function getCommitsSinceLastTag(service, root) {
  const lastTag = getLastTag(service, root)
  const range = lastTag ? `${lastTag}..HEAD` : 'HEAD'
  const releasePrefix = service.commitMessage('')
  return git(['log', '--no-merges', '--pretty=format:%s', range, '--', `${service.dir}/`], root)
    .split('\n')
    .filter((line) => line && !line.startsWith(releasePrefix))
}

export function buildEntryDraft(version, commits) {
  const today = new Date().toISOString().split('T')[0]
  const bullets = commits.length ? commits.map((c) => `- ${c}`).join('\n') : '- (изменений не найдено)'
  return `## [v${version}] — ${today}\n\n${bullets}`
}

export function editInTerminal(draft) {
  const tmpFile = join(tmpdir(), `vg-release-${Date.now()}.md`)
  writeFileSync(tmpFile, draft, 'utf-8')
  const defaultEditor = process.platform === 'win32' ? 'notepad' : 'nano'
  const editor = process.env.EDITOR || process.env.VISUAL || defaultEditor
  const [cmd, ...args] = editor.split(' ')
  const result = spawnSync(cmd, [...args, tmpFile], { stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.error) throw new Error(`не удалось открыть редактор «${editor}»: ${result.error.message}`)
  if (result.signal === 'SIGINT') {
    process.stdout.write('\nОтменено.\n')
    process.exit(0)
  }
  const entry = readFileSync(tmpFile, 'utf-8').trim()
  rmSync(tmpFile, { force: true })
  return entry
}

export function updateChangelog(changelogPath, entry) {
  let existing = ''
  try {
    existing = readFileSync(changelogPath, 'utf-8')
  } catch {
    // CHANGELOG ещё нет — первый выпуск
  }

  const body = existing.replace(/^# Changelog\n+/, '').trim()
  const newContent = body ? `# Changelog\n\n${entry}\n\n${body}\n` : `# Changelog\n\n${entry}\n`

  writeFileSync(changelogPath, newContent, 'utf-8')
}
