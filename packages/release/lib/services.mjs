import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Монорепо: сервис — apps/<имя> с package.json (без него приложение считается неначатым),
// тег <имя>/vX.Y.Z. Одно приложение в корне: сервис один, тег vX.Y.Z.
export function findServices(root) {
  const apps = join(root, 'apps')
  if (existsSync(apps)) {
    const names = readdirSync(apps, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(apps, d.name, 'package.json')))
      .map((d) => d.name)
      .sort()
    if (names.length) return names.map((name) => monorepoService(name))
  }
  if (existsSync(join(root, 'package.json'))) return [rootService()]
  return []
}

function monorepoService(name) {
  return {
    name,
    dir: `apps/${name}`,
    tagPrefix: `${name}/v`,
    commitMessage: (version) => `release(${name}): v${version}`,
  }
}

function rootService() {
  return { name: '.', dir: '.', tagPrefix: 'v', commitMessage: (version) => `release: v${version}` }
}
