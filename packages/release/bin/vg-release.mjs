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
  tagCommit,
  tagCommitAndPush,
} from '../lib/git.mjs'
import { confirm, select } from '../lib/prompt.mjs'
import { ALL, deployedRegions, readRegions, regionTag, versionReleased } from '../lib/regions.mjs'
import { findServices } from '../lib/services.mjs'
import { BUMP_TYPES, bumpVersion } from '../lib/version.mjs'

const USAGE = `vg-release — выпуск сервиса: версия, CHANGELOG, релизный коммит и тег.

Запускается на базовой ветке или в дереве без ветки, стоящем ровно на origin/<базовая ветка>.

Без флагов спрашивает всё сам. Флаги — для запуска без терминала (/vg-release-cut):
  --service <имя>        сервис из apps/<имя>; в проекте без apps/ — «.»
  --bump <patch|minor|major>
  --entry-file <путь>    готовая запись CHANGELOG вместо редактора
  --sha <sha>            выпускать, только если базовая ветка после сверки с origin стоит ровно на нём
  --region <регион>      all или регион из vgRelease.regions корневого package.json; тег получает суффикс -<регион>
  --redeploy             долить текущую версию в регион, куда она ещё не уехала: только тег, без коммита
  --yes                  не спрашивать подтверждения

Регионы — отдельные прод-выкатки одного кода. Проект объявляет их в корневом package.json:
  "vgRelease": { "regions": { "ru": "vitgarden.ru", "by": "vitgarden.by" } }`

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
      region: { type: 'string' },
      redeploy: { type: 'boolean', default: false },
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
if (opts.yes && opts.redeploy && !(opts.service && opts.region)) {
  fail('с --yes и --redeploy нужны --service и --region: спросить их будет некого')
}
if (opts.yes && !opts.redeploy && !(opts.service && opts.bump && opts['entry-file'])) {
  fail('с --yes нужны и --service, и --bump, и --entry-file: спросить их будет некого')
}
if (opts.redeploy && (opts.bump || opts['entry-file'])) {
  fail('--redeploy не поднимает версию и не пишет CHANGELOG: --bump и --entry-file с ним не нужны')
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

const regions = readRegions(root)
const regionNames = Object.keys(regions)
const regionLabel = (r) => (r === ALL ? `all — ${Object.values(regions).join(' + ')}` : `${r} — ${regions[r]}`)
if (opts.region && !regionNames.length)
  fail('--region: проект не объявил регионы (vgRelease.regions в корневом package.json)')
if (opts.region && opts.region !== ALL && !regionNames.includes(opts.region)) {
  fail(`нет региона ${opts.region}; есть: ${[ALL, ...regionNames].join(', ')}`)
}

// Версия уже уехала в часть регионов — её можно долить в остальные тем же релизным коммитом.
const deployed = regionNames.length ? deployedRegions(service, currentVersion, regions, root) : []
const pending = deployed.length ? regionNames.filter((r) => !deployed.includes(r)) : []

let redeploy = opts.redeploy
if (redeploy && !pending.length) {
  fail(`v${currentVersion} ещё не выпускалась по регионам или уже есть везде — доливать нечего`)
}
if (!redeploy && pending.length && !opts.bump && !opts.yes) {
  const actions = ['Новый выпуск', `Долить v${currentVersion} в ${pending.join(', ')}`]
  redeploy = (await select('Действие:', actions)) === 1
}

if (redeploy) {
  let region = opts.region
  if (region && !pending.includes(region))
    fail(`v${currentVersion} уже в ${region} или его нет среди ${pending.join(', ')}`)
  if (!region) region = pending.length === 1 ? pending[0] : pending[await select('Регион:', pending.map(regionLabel))]
  const tag = regionTag(service, currentVersion, region)
  const commit = tagCommit(regionTag(service, currentVersion, deployed[0]), root)

  console.log(`\n${BOLD}Сводка (долив):${NC}`)
  console.log(`  Сервис:  ${CYAN}${service.name}${NC}`)
  console.log(`  Версия:  ${GREEN}${currentVersion}${NC} ${DIM}(без новой версии, CHANGELOG и коммита)${NC}`)
  console.log(`  Регион:  ${CYAN}${regionLabel(region)}${NC}`)
  console.log(`  Тег:     ${GREEN}${tag}${NC} ${DIM}→ ${commit.slice(0, 8)}${NC}\n`)

  if (!opts.yes && !(await confirm('Долить?'))) {
    console.log('Отменено, ничего не изменено.')
    process.exit(0)
  }
  try {
    tagCommitAndPush(tag, commit, root)
  } catch {
    fail(`push не прошёл — тег остался только локально. Убрать: ${CYAN}git tag -d ${tag}${NC}, затем запустить снова`)
  }
  console.log(`\n${GREEN}${BOLD}Готово!${NC} Тег ${CYAN}${tag}${NC} отправлен.`)
  process.exit(0)
}

let bump = opts.bump
if (bump && !BUMP_TYPES.includes(bump)) fail(`--bump — одно из ${BUMP_TYPES.join(', ')}`)
if (!bump) {
  const items = BUMP_TYPES.map((t) => `${t}  →  ${bumpVersion(currentVersion, t)}`)
  bump = BUMP_TYPES[await select('Тип версии:', items)]
}
const newVersion = bumpVersion(currentVersion, bump)

let region = ALL
if (opts.region) region = opts.region
else if (regionNames.length && opts.yes) fail('проект объявил регионы — с --yes нужен и --region')
else if (regionNames.length)
  region = [ALL, ...regionNames][await select('Регион:', [ALL, ...regionNames].map(regionLabel))]
const tag = regionTag(service, newVersion, region)

if (versionReleased(service, newVersion, root))
  fail(`версия ${CYAN}${newVersion}${NC} у ${service.name} уже выпускалась`)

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
if (regionNames.length) console.log(`  Регион:  ${CYAN}${regionLabel(region)}${NC}`)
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
