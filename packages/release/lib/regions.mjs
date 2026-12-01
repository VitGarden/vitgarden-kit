import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from './git.mjs'

export const ALL = 'all'

// Регион — отдельная прод-выкатка того же кода (свой домен, свой вебхук). Деплой-воркфлоу
// проекта читает регион из суффикса тега: без суффикса — все регионы.
export function readRegions(root) {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')).vgRelease?.regions ?? {}
  } catch {
    return {}
  }
}

export function regionTag(service, version, region) {
  const base = `${service.tagPrefix}${version}`
  return region === ALL ? base : `${base}-${region}`
}

// Регионы, куда версия уже уехала. Тег без суффикса покрывает все.
export function deployedRegions(service, version, regions, root) {
  const tags = new Set(git(['tag', '-l', `${service.tagPrefix}${version}*`], root).split('\n'))
  const names = Object.keys(regions)
  if (tags.has(regionTag(service, version, ALL))) return names
  return names.filter((r) => tags.has(regionTag(service, version, r)))
}

// Есть ли у версии тег — без суффикса или с любым регионом, локально или на origin.
export function versionReleased(service, version, root) {
  const base = `${service.tagPrefix}${version}`
  const isVersionTag = (tag) => tag === base || tag.startsWith(`${base}-`)
  const local = git(['tag', '-l', `${base}*`], root).split('\n')
  const remote = git(['ls-remote', '--tags', 'origin', `refs/tags/${base}*`], root)
    .split('\n')
    .map((line) => line.split('refs/tags/')[1] ?? '')
  return [...local, ...remote].some(isVersionTag)
}
