# vitgarden-kit

Общие конфиги и плагин Claude Code для проектов VitGarden.

## Claude Code

Плагин `vitgarden` — команды задач: `/vg-issue-create` → `/vg-issue-plan` → `/vg-issue-develop`,
и выпуск: `/vg-release-cut`.
Каждая печатает справку по `--help`.

В проекте — `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "vitgarden": { "source": { "source": "github", "repo": "VitGarden/vitgarden-kit" } }
  },
  "enabledPlugins": { "vitgarden@vitgarden": true }
}
```

и `.claude/vg-project.md` по [шаблону](plugins/vitgarden/templates/vg-project.md). Claude Code
предложит поставить плагин при первом запуске в проекте; вручную —
`/plugin install vitgarden@vitgarden`.

## Выпуск

`vg-release` поднимает версию сервиса, дописывает CHANGELOG, коммитит `release(<сервис>): vX.Y.Z`
в базовую ветку и атомарно пушит тег `<сервис>/vX.Y.Z` (для приложения в корне — `vX.Y.Z`).
Сервисы — `apps/*/package.json`. Ставить не нужно — корневой `package.json` проекта:

```json
{ "scripts": { "release": "pnpm dlx @vitgarden-dev/release@1" } }
```

Отдельные прод-выкатки одного кода (домены `.ru` и `.by`) — регионы. Проект объявляет их в корневом
`package.json`, регион уходит суффиксом тега `<сервис>/vX.Y.Z-<регион>`, а версию, выкаченную не во все
регионы, можно долить в остальные без нового коммита:

```json
{ "vgRelease": { "regions": { "ru": "vitgarden.ru", "by": "vitgarden.by" } } }
```

`pnpm release` спрашивает всё в терминале; `/vg-release-cut` запускает его с флагами
(`--help` — их список) после проверки задач и одобрения плана.

## Prettier

```sh
pnpm add -D prettier @vitgarden-dev/prettier-config
```

`package.json`: `"prettier": "@vitgarden-dev/prettier-config"`.

## TypeScript

```sh
pnpm add -D @vitgarden-dev/tsconfig
```

`tsconfig.json`: `"extends": "@vitgarden-dev/tsconfig/base.json"`.

## ESLint

Next.js 16+:

```sh
pnpm add -D eslint eslint-config-next @vitgarden-dev/eslint-config
```

```js
// eslint.config.mjs
import vitgarden from '@vitgarden-dev/eslint-config/next'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([...vitgarden, globalIgnores(['.next/**', 'next-env.d.ts'])])
```

Node, Strapi, NestJS:

```sh
pnpm add -D eslint @eslint/js typescript-eslint @vitgarden-dev/eslint-config
```

```js
import vitgarden from '@vitgarden-dev/eslint-config/node'

export default [...vitgarden]
```

Только правила, без пресета: `import { conventions } from '@vitgarden-dev/eslint-config/conventions'`.
