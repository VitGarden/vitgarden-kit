import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { parse } from 'yaml'

export const ROOT = join(import.meta.dirname, '..')
export const PLUGIN = 'plugins/vitgarden'
export const COMMANDS = ['vg-issue-create', 'vg-issue-plan', 'vg-issue-develop', 'vg-release-cut']

export const read = (root, ...path) => readFileSync(join(root, ...path), 'utf-8')
export const readJson = (root, ...path) => JSON.parse(read(root, ...path))

export function frontmatter(text) {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(text)
  if (!block) throw new Error('нет шапки')
  return parse(block[1], { strict: true })
}

const names = (dir) => (existsSync(dir) ? readdirSync(dir) : [])

export const skillNames = (root) => names(join(root, PLUGIN, 'skills')).filter((name) => !name.startsWith('.'))

export const roleNames = (root) => names(join(root, PLUGIN, 'agents')).map((file) => basename(file, '.md'))

// Все тексты, которые читает модель, кроме самого словаря Codex.
export function texts(root) {
  return readdirSync(join(root, PLUGIN), { recursive: true })
    .filter((path) => /^(skills|agents|commands)\/.*\.md$/.test(path))
    .map((path) => ({ path, text: read(root, PLUGIN, path) }))
}

export function marketplaceProblems(root) {
  const entry = readJson(root, '.agents/plugins/marketplace.json').plugins.find(({ name }) => name === 'vitgarden')
  if (!entry) return ['в marketplace Codex нет vitgarden']
  const manifest = join(root, entry.source.path, 'plugin.json')
  if (!existsSync(manifest)) return [`нет манифеста ${entry.source.path}/plugin.json`]
  const codex = JSON.parse(readFileSync(manifest, 'utf-8'))
  const claude = readJson(root, entry.source.path, '.claude-plugin/plugin.json')
  return ['name', 'version']
    .filter((field) => !codex[field] || codex[field] !== claude[field])
    .map((field) => `${field}: Codex ${codex[field]}, Claude Code ${claude[field]}`)
}

export function skillProblems(root) {
  const problems = []
  for (const name of skillNames(root)) {
    try {
      const meta = frontmatter(read(root, PLUGIN, 'skills', name, 'SKILL.md'))
      if (meta.name !== name) problems.push(`${name}: name в шапке — ${meta.name}`)
      if (typeof meta.description !== 'string' || !meta.description) problems.push(`${name}: нет description`)
    } catch (error) {
      problems.push(`${name}: ${error.message}`)
    }
  }
  const known = new Set([...skillNames(root), ...roleNames(root)])
  for (const { path, text } of texts(root)) {
    for (const [, target] of text.matchAll(/vitgarden:([a-z][a-z-]*)/g)) {
      if (!known.has(target)) problems.push(`${path}: ссылка на несуществующий vitgarden:${target}`)
    }
  }
  return problems
}

export function commandProblems(root) {
  const found = [
    ...names(join(root, PLUGIN, 'commands')).map((file) => basename(file, '.md')),
    ...skillNames(root).map((name) => {
      try {
        return frontmatter(read(root, PLUGIN, 'skills', name, 'SKILL.md')).name
      } catch {
        return name
      }
    }),
  ]
  return COMMANDS.map((name) => [name, found.filter((other) => other === name).length])
    .filter(([, count]) => count !== 1)
    .map(([name, count]) => `${name}: объявлена ${count} раз`)
}

// Механизм Claude Code → как он назван в первой колонке словаря.
const MECHANISMS = [
  [/\$ARGUMENTS/g, '$ARGUMENTS'],
  [/`(?:AskUserQuestion|EnterPlanMode|ExitPlanMode|EnterWorktree|ExitWorktree|Agent|Explore)`/g],
  [/`(?:Skill|Task(?:Create|Update|List|Output|Stop)|TodoWrite|SendMessage|Monitor|WebFetch|WebSearch|Artifact)`/g],
  [/subagent_type/g],
  [/\/(?:code-review|security-review|clear|compact)\b/g],
  [/mcp__\w+/g],
  [/model: (?:sonnet|opus|haiku)/g],
  [/\/(?:vg-issue-create|vg-issue-plan|vg-issue-develop|vg-release-cut)\b/g],
  [/транскрипт[а-я]* (?:каждого )?агента/g, 'транскрипт агента'],
  [/scratchpad/g],
  [/Generated with \[Claude Code\]/g],
]

export function dictionaryProblems(root) {
  const keys = read(root, PLUGIN, 'references/codex.md')
    .split('\n')
    .filter((line) => line.startsWith('| '))
    .map((line) => line.split('|'))
    .filter((cells) => cells[2]?.trim())
    .map((cells) => cells[1])
  const covered = (mechanism) => keys.some((key) => key.includes(mechanism))
  const problems = []
  for (const { path, text } of texts(root)) {
    const used = new Set(
      MECHANISMS.flatMap(([pattern, key]) => [...text.matchAll(pattern)].map(([m]) => key ?? m.replaceAll('`', '')))
    )
    for (const mechanism of used) {
      if (!covered(mechanism)) problems.push(`${path}: в словаре нет ${mechanism}`)
    }
    const link = /\]\(([^)]*references\/codex\.md)\)/.exec(text)
    const leads = link && existsSync(join(root, PLUGIN, dirname(path), link[1]))
    if (used.size > 0 && !leads) problems.push(`${path}: нет ссылки на словарь`)
  }
  return problems
}
