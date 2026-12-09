# @vitgarden-dev/logger — формат логов VitGarden

Спецификация для сервиса, который пишет логи этим пакетом. Подключение в Nest, Express, Strapi и
Next.js — README корня vitgarden-kit, общие правила — monitoring-vitgarden#11. Файл публикуется с
пакетом: в сервисе он лежит в `node_modules/@vitgarden-dev/logger/CLAUDE.md`.

## Строка

Одна запись — одна JSON-строка в stdout, синхронно. Поля пакета: `level` строкой, `time` ISO UTC,
`context`, `msg`; `err` — у ошибок. `service`, `env`, `project`, `server` сервис не пишет: это метки
Alloy. `context` в строке один: поле записи перекрывает `child({ context })`, тот — опцию логгера;
в Nest это имя класса `Logger`.

## Уровень и маскировка задаёт сервис

Пакет — механизм: формат, `err`, HTTP-строка, адаптеры и стратегии маскировки. Что маскировать и
какой уровень — решает сервис опциями. Встроенного словаря ключей нет: без `mask` в строку уходит
всё как есть.

```ts
createLogger({
  context: 'LeadService',
  level: 'info', // trace, debug, info, warn, error, fatal, silent; по умолчанию info
  mask: {
    email: ['customer.email', '*.email'],
    phone: ['customer.phone', 'items[*].phone'],
    name: ['customer.name'],
    redact: ['token', 'customer.address', 'bitrix.auth'],
  },
})
```

`LOG_LEVEL` пакет сам не читает: сервис передаёт уровень из своего конфига. Неизвестный уровень и
неизвестная стратегия — ошибка создания логгера. Те же `level` и `mask` принимают
`nestLoggerParams`, `httpLoggerOptions`, `strapiLoggerConfig` и `register` из `/next`.

| Стратегия | Значение                | В строке         |
| --------- | ----------------------- | ---------------- |
| `email`   | `ivan.petrov@gmail.com` | `i***@gmail.com` |
| `phone`   | `+375 29 123-45-67`     | `+375*******67`  |
| `phone`   | `375291234567` числом   | `375*******67`   |
| `name`    | `Ivan Petrov`           | `I*** P***`      |
| `redact`  | что угодно, и объект    | `[REDACTED]`     |

Пути — синтаксис redact pino: `a.b`, `a["x-api-key"]`, `items[*].phone`, `*.email`. `*` — ровно
один уровень: `*.email` скрывает `customer.email`, но не корневой `email`. Путь, которого нет в
записи, ничего не добавляет. Объект под `email`, `phone` или `name` скрывается целиком, массив
почт или телефонов — поэлементно. Путь и под `redact`, и под частичной стратегией — `[REDACTED]`.
Маскируются и привязки `child()`, и вывод `serializers`. Объекты из `console.*` в `/next` лежат в
поле `args`: путь к ним — `args[*].email`, корневой `email` их не скрывает.

Текст `msg`, `err.message` и `err.stack` пакет не разбирает: почта в `msg` уйдёт в лог открытой.
Поэтому `msg` — английская константа, одна на событие (`Lead saved`, `Lead not delivered to
Bitrix`): по ней ищут и строят алерты. Данные — полями camelCase, связь строк — идентификаторы
(`leadId`, `requestId`). Страховка по тексту — только в Alloy (monitoring-vitgarden#18).

Ошибка — в `err`: `log.error({ err, leadId }, 'Lead not delivered to Bitrix')`. В строку попадают
только `type`, `message`, `stack`, `code` и `cause` — `config`, `request` и `response` axios нет.
`Buffer` и `Uint8Array` пишутся размером (`[binary 16 bytes]`), объект с бросающим геттером —
`[Unserializable]`.

`logUnmasked(log, 'error', { lead }, 'Lead not sent')` не применяет `email`, `phone` и `name` и
добавляет `"unmasked":true`; пути `redact` всё равно `[REDACTED]`. Только для строки сбоя доставки
заявки: Alloy не маскирует такие строки лишь в потоке лендингов.

Векторы стратегий — `test/vectors.json`, общие с Alloy: меняешь правило — меняй и там. pino
закреплён на `~10.4.0`: censor получает путь с первым `*` символом pino — после подъёма прогони тесты.

## Примеры строк

С `mask` из примера выше:

```json
{"level":"debug","time":"2026-12-06T11:48:33.813Z","context":"LeadService","leadId":5,"attempt":2,"msg":"Bitrix request sent"}
{"level":"info","time":"2026-12-06T11:48:33.813Z","context":"LeadService","leadId":5,"customer":{"email":"i***@gmail.com","phone":"+375*******67","name":"I*** P***"},"msg":"Lead saved"}
{"level":"warn","time":"2026-12-06T11:48:33.813Z","context":"LeadService","leadId":5,"retryInMs":3000,"msg":"Bitrix rate limited"}
{"level":"error","time":"2026-12-06T11:48:33.813Z","context":"LeadService","err":{"type":"AxiosError","message":"Request failed with status code 502","stack":"AxiosError: Request failed with status code 502\n    at …","code":"ERR_BAD_RESPONSE"},"leadId":5,"msg":"Lead not delivered to Bitrix"}
{"level":"fatal","time":"2026-12-06T11:48:33.814Z","context":"LeadService","err":{"type":"Error","message":"connect ECONNREFUSED 127.0.0.1:5432","stack":"Error: connect ECONNREFUSED 127.0.0.1:5432\n    at …"},"msg":"Database unavailable"}
```

HTTP — одна строка на запрос, без тел, заголовков, cookie и query. Уровень: 5xx — `error` с `err`,
404 и 405 — `debug` (это почти всегда сканеры), прочие 4xx — `warn`, `/health` — `debug`, прочее —
`info`. Записи внутри запроса несут `requestId`:

```json
{
  "level": "info",
  "time": "2026-12-06T11:48:33.818Z",
  "context": "api",
  "requestId": "b1c2",
  "method": "GET",
  "path": "/leads/7",
  "status": 200,
  "durationMs": 12,
  "msg": "Request completed"
}
```

В `/next` ошибки `console.error` и `onRequestError` (`msg` — `Request failed`) пишутся на `error`.
Исключение — известные ошибки Next на испорченный запрос клиента, их шлют боты и сканеры: они на
`warn`. Пока это одна — `The router state header was sent but could not be parsed.`

## Запросы LogQL

```logql
# ошибки сервиса
{project="vitgarden", service="lead-gateway"} | json | level=~"error|fatal"

# событие алерта — по msg дословно
{service="lead-gateway"} | json | msg="Lead not delivered to Bitrix"

# все строки одного запроса
{project="vitgarden"} | json | requestId="b1c2"

# медленные запросы
{service="api"} | json | msg="Request completed" | durationMs > 1000

# 5xx по путям за 5 минут
sum by (path) (count_over_time({service="api"} | json | status >= 500 [5m]))

# история заявки
{project="vitgarden"} | json | leadId="5"
```
