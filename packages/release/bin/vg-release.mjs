#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { buildEntryDraft, editInTerminal, getCommitsSinceLastTag, updateChangelog } from '../lib/changelog.mjs'
import { BOLD, CYAN, DIM, GREEN, NC, RED, YELLOW } from '../lib/colors.mjs'
import {
  commitRelease,
  getBaseBranch,
  getCurrentBranch,
  getRoot,
  hasTrackedChanges,
  headSha,
  syncDetached,
  syncWithOrigin,
  tagAndPush,
  tagExists,
} from '../lib/git.mjs'
import { confirm, select } from '../lib/prompt.mjs'
import { findServices } from '../lib/services.mjs'
import { BUMP_TYPES, bumpVersion } from '../lib/version.mjs'

const USAGE = `vg-release — выпуск сервиса: версия, CHANGELOG, релизный коммит и тег.

Запускается на базовой ветке или в дереве без ветки, стоящем ровно на origin/<базовая ветка>.

Без флагов спрашивает всё сам. Флаги — для запуска без терминала (/vg-release-cut):
  --service <имя>        сервис из apps/<имя>; в проекте без apps/ — «.»
  --bump <patch|minor|major>
  --entry-file <путь>    готовая запись CHANGELOG вместо редактора
  --sha <sha>            выпускать, только если базовая ветка после сверки с origin стоит ровно на нём
  --yes                  не спрашивать подтверждения`

process.on('SIGINT', () => {
  process.stdout.write('\nОтменено.\n')
  process.exit(0)
})

function fail(message) {
  console.error(`\n${RED}${BOLD}Ошибка:${NC} ${message}`)
  process.exit(1)
}

let opts
try {
  opts = parseArgs({
    options: {
      service: { type: 'string' },
      bump: { type: 'string' },
      'entry-file': { type: 'string' },
      sha: { type: 'string' },
      yes: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  }).values
} catch (e) {
  fail(`${e.message}\n\n${USAGE}`)
}
if (opts.help) {
  console.log(USAGE)
  process.exit(0)
}
if (opts.yes && !(opts.service && opts.bump && opts['entry-file'])) {
  fail('с --yes нужны и --service, и --bump, и --entry-file: спросить их будет некого')
}

const root = getRoot(process.cwd())
const branch = getBaseBranch(root)

const detached = getCurrentBranch(root) === 'HEAD'
if (!detached && getCurrentBranch(root) !== branch) {
  fail(`выпуск делается с ветки ${CYAN}${branch}${NC}, а сейчас ${YELLOW}${getCurrentBranch(root)}${NC}`)
}
if (hasTrackedChanges(root)) {
  fail('в рабочем дереве есть незакоммиченные правки — закоммитьте или уберите их')
}

console.log(`\n${DIM}Сверяю ${branch} с origin...${NC}`)
if (detached) {
  if (!syncDetached(branch, root)) fail(`дерево без ветки должно стоять ровно на origin/${branch}`)
} else {
  const sync = syncWithOrigin(branch, root)
  if (!sync.ok) {
    fail(
      `локальный ${branch} разошёлся с origin/${branch}: своих коммитов ${sync.ahead}, чужих ${sync.behind}. ` +
        `Коммиты попадают в ${branch} через PR — уберите их с локального ${branch}`
    )
  }
}
if (opts.sha && !headSha(root).startsWith(opts.sha)) {
  fail(`${branch} ушёл вперёд: ожидался ${opts.sha}, сейчас ${headSha(root)}. Соберите выпуск заново`)
}

const services = findServices(root)
if (!services.length) fail('не нашёл ни одного сервиса: нет ни apps/*/package.json, ни package.json в корне')

let service = services[0]
if (opts.service) {
  service = services.find((s) => s.name === opts.service)
  if (!service) fail(`нет сервиса ${opts.service}; есть: ${services.map((s) => s.name).join(', ')}`)
} else if (services.length > 1) {
  const names = services.map((s) => s.name)
  service = services[await select('Сервис:', names)]
}

const pkgPath = join(root, service.dir, 'package.json')
const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
const currentVersion = pkg.version
if (!/^\d+\.\d+\.\d+$/.test(currentVersion ?? '')) fail(`в ${service.dir}/package.json нет версии вида X.Y.Z`)

console.log(`\n${DIM}Сейчас: ${service.name}@${currentVersion}${NC}`)

let bump = opts.bump
if (bump && !BUMP_TYPES.includes(bump)) fail(`--bump — одно из ${BUMP_TYPES.join(', ')}`)
if (!bump) {
  const items = BUMP_TYPES.map((t) => `${t}  →  ${bumpVersion(currentVersion, t)}`)
  bump = BUMP_TYPES[await select('Тип версии:', items)]
}
const newVersion = bumpVersion(currentVersion, bump)
const tag = `${service.tagPrefix}${newVersion}`

if (tagExists(tag, root)) fail(`тег ${CYAN}${tag}${NC} уже существует`)

const entry = opts['entry-file']
  ? readFileSync(opts['entry-file'], 'utf-8').trim()
  : editInTerminal(buildEntryDraft(newVersion, getCommitsSinceLastTag(service, root)))

if (!entry) {
  console.log('\nЗапись CHANGELOG пустая — выпуск отменён, ничего не изменено.')
  process.exit(0)
}

const commitMessage = service.commitMessage(newVersion)
console.log(`\n${BOLD}Сводка:${NC}`)
console.log(`  Сервис:  ${CYAN}${service.name}${NC}`)
console.log(`  Версия:  ${YELLOW}${currentVersion}${NC} → ${GREEN}${newVersion}${NC}`)
console.log(`  Тег:     ${GREEN}${tag}${NC}`)
console.log(`  Коммит:  ${GREEN}${commitMessage}${NC}`)
console.log(`\n${BOLD}Запись CHANGELOG:${NC}\n`)
console.log(entry)
console.log(`${DIM}─────────────────────────${NC}\n`)

if (!opts.yes && !(await confirm('Выпустить?'))) {
  console.log('Отменено, ничего не изменено.')
  process.exit(0)
}

pkg.version = newVersion
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
console.log(`\n${GREEN}Обновлён${NC} ${service.dir}/package.json → ${newVersion}`)

const changelog = join(service.dir, 'CHANGELOG.md')
updateChangelog(join(root, changelog), entry)
console.log(`${GREEN}Обновлён${NC} ${changelog}`)

commitRelease([join(service.dir, 'package.json'), changelog], commitMessage, root)
try {
  tagAndPush(branch, tag, root)
} catch {
  fail(
    `push не прошёл — коммит и тег остались только локально. Откатить: ` +
      `${CYAN}git tag -d ${tag} && git reset --hard origin/${branch}${NC}, затем запустить выпуск заново`
  )
}

console.log(`\n${GREEN}${BOLD}Готово!${NC} Тег ${CYAN}${tag}${NC} отправлен.`)
