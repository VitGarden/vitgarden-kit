# vitgarden-kit

Общие конфиги проектов VitGarden.

## Prettier

```sh
pnpm add -D prettier @vitgarden/prettier-config
```

`package.json`: `"prettier": "@vitgarden/prettier-config"`.

## TypeScript

```sh
pnpm add -D @vitgarden/tsconfig
```

`tsconfig.json`: `"extends": "@vitgarden/tsconfig/base.json"`.

## ESLint

Next.js 16+:

```sh
pnpm add -D eslint eslint-config-next @vitgarden/eslint-config
```

```js
// eslint.config.mjs
import vitgarden from '@vitgarden/eslint-config/next'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([...vitgarden, globalIgnores(['.next/**', 'next-env.d.ts'])])
```

Node, Strapi, NestJS:

```sh
pnpm add -D eslint @eslint/js typescript-eslint @vitgarden/eslint-config
```

```js
import vitgarden from '@vitgarden/eslint-config/node'

export default [...vitgarden]
```

Только правила, без пресета: `import { conventions } from '@vitgarden/eslint-config/conventions'`.
