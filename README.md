# vitgarden-kit

Общие конфиги и плагин Claude Code и Codex для проектов VitGarden.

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

## Codex

Тот же плагин и те же команды. **В живом Codex это ещё не проверялось**: подключение собрано
по [документации](https://developers.openai.com/codex/plugins), расхождения с ней — в задачу.

1. Подключи marketplace:

   ```sh
   codex plugin marketplace add VitGarden/vitgarden-kit
   ```

2. Поставь плагин: в `codex` введи `/plugins`, открой вкладку VitGarden и установи `vitgarden`.
   Начни новую сессию.
3. Войди в GitHub CLI: `gh auth login`. Команды ходят в GitHub через `gh`, MCP не нужен.
4. Открой песочнице сеть и `.git` — по умолчанию Codex закрывает и то и другое, а команды
   коммитят и пушат. В `~/.codex/config.toml`:

   ```toml
   default_permissions = "vitgarden"

   [permissions.vitgarden]
   extends = ":workspace"

   [permissions.vitgarden.workspace_roots]
   "/абсолютный/путь/к/проекту" = true

   [permissions.vitgarden.filesystem.":workspace_roots"]
   ".git" = "write"

   [permissions.vitgarden.network]
   enabled = true
   ```

   Убери оттуда же `sandbox_mode` и `[sandbox_workspace_write]`: с профилем они не сочетаются.
   Каждая команда начинает с проверки доступа и, если его не хватает, печатает этот блок
   с путём проекта и останавливается.

Команды вызываются через `$`: `$vg-issue-create` → `$vg-issue-plan 457` → `$vg-issue-develop 457`,
выпуск — `$vg-release-cut`. Набери `$vg` и выбери из списка: Codex может показать имя
с префиксом плагина. Справка — `$vg-issue-plan --help`.

В проекте нужен тот же `.claude/vg-project.md`, что и для Claude Code. Состояние задачи лежит
в GitHub и git, поэтому начатое в одном инструменте продолжается в другом.

Обновление — `codex plugin marketplace upgrade vitgarden` и новая сессия.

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

## Логи

`@vitgarden-dev/logger` — одна JSON-строка на запись в stdout и маскировка по путям полей. Формат
пакет держит сам, а уровень и что маскировать задаёт сервис: без `level` — `info`, без `mask` не
маскируется ничего. `LOG_LEVEL` пакет не читает — сервис передаёт его сам.

```sh
pnpm add @vitgarden-dev/logger
```

```ts
import { createLogger, logUnmasked } from '@vitgarden-dev/logger'

const log = createLogger({
  context: 'LeadService',
  level: 'debug',
  mask: {
    email: ['customer.email'],
    phone: ['customer.phone', 'items[*].phone'],
    name: ['customer.name'],
    redact: ['token', 'customer.address', '*.apiKey'],
  },
})
log.info({ leadId: 5 }, 'Lead saved')
log.error({ err }, 'Lead not delivered to Bitrix')
```

Те же `level` и `mask` принимают `nestLoggerParams`, `httpLoggerOptions`, `strapiLoggerConfig` и
`register` из `/next`. Стратегии, пути и примеры строк —
[`packages/logger/CLAUDE.md`](packages/logger/CLAUDE.md).

NestJS (`pnpm add nestjs-pino pino-http`):

```ts
import { LoggerModule, Logger } from 'nestjs-pino'
import { nestLoggerParams } from '@vitgarden-dev/logger/nest'

@Module({ imports: [LoggerModule.forRoot(nestLoggerParams({ level, mask }))] })
export class AppModule {}

const app = await NestFactory.create(AppModule, { bufferLogs: true })
app.useLogger(app.get(Logger))
```

Express (`pnpm add pino-http`): `app.use(pinoHttp(httpLoggerOptions({ level, mask })))`, `httpLoggerOptions`
из корня пакета.

Strapi 5 — `config/logger.ts` и выключенный баннер запуска (`config/server.ts`:
`logger: { startup: { enabled: false } }`):

```ts
import { strapiLoggerConfig } from '@vitgarden-dev/logger/strapi'

export default strapiLoggerConfig({ context: 'strapi', level, mask })
```

Next.js — `instrumentation.ts`. Пакет загружается только в рантайме nodejs: edge-сборка его не тянет.

```ts
import type { Instrumentation } from 'next'

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { register } = await import('@vitgarden-dev/logger/next')
    register({ level, mask })
  }
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { onRequestError } = await import('@vitgarden-dev/logger/next')
    onRequestError(...args)
  }
}
```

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
