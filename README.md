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

## Логи

`@vitgarden-dev/logger` — одна JSON-строка на запись в stdout и маскировка секретов и персональных
данных. Формат и уровень сервис сам не настраивает: уровень — `LOG_LEVEL`, по умолчанию `info`.

```sh
pnpm add @vitgarden-dev/logger
```

```ts
import { createLogger, logUnmasked } from '@vitgarden-dev/logger'

const log = createLogger({ context: 'LeadService' })
log.info({ leadId: 5 }, 'Lead saved')
log.error({ err }, 'Lead not delivered to Bitrix')
```

`msg` — английская константа без подстановок, данные — полями: маскировка идёт только по ключу
поля, текст `msg`, `err.message` и строк под прочими ключами пакет не разбирает (подстановки в
`msg` запрещает правило eslint `vitgarden/log-message`). Почта, телефон и имя под своими ключами
маскируются частично, адрес и свободный текст — целиком, секреты — `[REDACTED]`; привязки и
`serializers` `child()` — так же, буфер пишется только размером, объект с бросающим геттером —
`[Unserializable]`. Словарь ключей — `maskKeys`, свои ключи-секреты —
`createLogger({ redactKeys: ['webhookUrl'] })`. Строку без маскировки персональных данных
(сбой доставки заявки) пишет только `logUnmasked(log, 'error', { lead }, 'Lead not sent')`.
Те же правила для отдельного значения — `maskEmail`, `maskPhone`, `maskName`. Правила, словарь и
примеры строк — [`packages/logger/CLAUDE.md`](packages/logger/CLAUDE.md).
pino закреплён на `~10.4.0` и поднимается осознанно, с прогоном тестов AC-15 и AC-23: маскировка
`child()` держится на внутренних символах pino.

NestJS (`pnpm add nestjs-pino pino-http`):

```ts
import { LoggerModule, Logger } from 'nestjs-pino'
import { nestLoggerParams } from '@vitgarden-dev/logger/nest'

@Module({ imports: [LoggerModule.forRoot(nestLoggerParams())] })
export class AppModule {}

const app = await NestFactory.create(AppModule, { bufferLogs: true })
app.useLogger(app.get(Logger))
```

Express (`pnpm add pino-http`): `app.use(pinoHttp(httpLoggerOptions()))`, `httpLoggerOptions`
из корня пакета.

Strapi 5 — `config/logger.ts` и выключенный баннер запуска (`config/server.ts`:
`logger: { startup: { enabled: false } }`):

```ts
import { strapiLoggerConfig } from '@vitgarden-dev/logger/strapi'

export default strapiLoggerConfig({ context: 'strapi' })
```

Next.js — `instrumentation.ts`. Пакет загружается только в рантайме nodejs: edge-сборка его не тянет.

```ts
import type { Instrumentation } from 'next'

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { register } = await import('@vitgarden-dev/logger/next')
    register()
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

Оба пресета держат `vitgarden/log-message`: сообщение логгера (`log.info`, `this.logger.warn`,
логгер из `child()`) — строковая константа без шаблонов, конкатенации и `%s`/`%d`/`%j`/`%o`,
данные — полями. Логгер маскирует только поля, текст сообщения уходит в лог как есть.
