# vitgarden-kit

Общие конфиги и плагин Claude Code для проектов VitGarden.

## Claude Code

Плагин `vitgarden` — команды задач: `/vg-issue-create` → `/vg-issue-plan` → `/vg-issue-develop`.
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
