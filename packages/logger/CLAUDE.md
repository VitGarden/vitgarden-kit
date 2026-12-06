# @vitgarden-dev/logger — формат логов VitGarden

Спецификация для сервиса, который пишет логи этим пакетом. Подключение в Nest, Express, Strapi и
Next.js — README корня vitgarden-kit, общие правила — monitoring-vitgarden#11. Файл публикуется с
пакетом: в сервисе он лежит в `node_modules/@vitgarden-dev/logger/CLAUDE.md`.

## Строка

Одна запись — одна JSON-строка в stdout, синхронно. Поля пакета: `level` строкой, `time` ISO UTC,
`context`, `msg`; `err` — у ошибок. `service`, `env`, `project`, `server` сервис не пишет: это метки
Alloy. Уровень — `LOG_LEVEL` (`trace`…`fatal`, `silent`), по умолчанию `info`.

## msg и поля

- `msg` — английская константа, одна на событие: `Lead saved`, `Lead not delivered to Bitrix`. По
  ней ищут и строят алерты — не меняй текст без правки алертов.
- Никаких подстановок в `msg`: ни шаблонов, ни конкатенации, ни `%s`/`%d`/`%j`/`%o`. Это держит
  правило `vitgarden/log-message` из `@vitgarden-dev/eslint-config`.
- Данные — полями, camelCase: `log.info({ leadId: 5 }, 'Lead saved')`. Связь строк — идентификаторы
  (`leadId`, `requestId`), а не персональные данные.
- Ошибка — в `err`: `log.error({ err, leadId }, 'Lead not delivered to Bitrix')`. В строку попадают
  только `type`, `message`, `stack`, `code` и `cause` — `config`, `request` и `response` axios нет.

## Маскировка

Только по ключу поля, на любой глубине, без учёта регистра, `_` и `-`. Текст `msg`, `err.message`,
`err.stack` и строки под прочими ключами пишутся как есть — почта в `msg` уйдёт в лог открытой.
Страховка по тексту — только в Alloy (monitoring-vitgarden#18).

Словарь — экспорт `maskKeys`; «подстрока» — часть нормализованного ключа, «целиком» — весь ключ.

| Ключ                                                                                                                                                                        | Пример значения               | В строке            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------- |
| подстрока `password`, `passwd`, `pwd`, `passphrase`, `authorization`, `cookie`, `apikey`, `token`, `secret`, `privatekey`, `credential`, `signature`, `sessionid`, `sessid` | `{ token: 'abc' }`            | `[REDACTED]`        |
| целиком `session`, `sid`, `connect.sid`, `auth`, `jwt`, `otp`, `pin`, `cvv`, `cvc`                                                                                          | `{ sid: 'abc' }`              | `[REDACTED]`        |
| подстрока из `redactKeys` сервиса                                                                                                                                           | `{ webhookUrl: 'https://…' }` | `[REDACTED]`        |
| подстрока `email`                                                                                                                                                           | `ivan.petrov@gmail.com`       | `i***@gmail.com`    |
| подстрока `phone`                                                                                                                                                           | `+375 29 123-45-67`           | `+375*******67`     |
| целиком `name`, `fullName`, `firstName`, `lastName`, `middleName`, `surname`, `patronymic`, `fio`, `contactName`                                                            | `Ivan Petrov`                 | `I*** P***`         |
| целиком `address`, `comment`, `subject`, `body`, `text`, `html`                                                                                                             | любой текст                   | `[REDACTED]`        |
| любой ключ, значение — `Buffer` или `Uint8Array`                                                                                                                            | 16 байт                       | `[binary 16 bytes]` |
| любой ключ, объект с бросающим геттером                                                                                                                                     | `Proxy`                       | `[Unserializable]`  |

Секрет, почта и телефон со значением-объектом скрываются целиком, массив почт или телефонов — поэлементно. Ключи `msg` и `message` не маскируются. Привязки
`child()` и вывод `serializers` маскируются так же, как поля. `page`, `status`, `code`,
`sessionCount` — не секреты.

`logUnmasked(log, 'error', { lead }, 'Lead not sent')` пишет почту, телефон и имя целиком и
добавляет `"unmasked":true`; секреты всё равно `[REDACTED]`. Только для строки сбоя доставки заявки:
Alloy не маскирует такие строки лишь в потоке лендингов.

Векторы значений — `test/vectors.json`, общие с Alloy: меняешь правило — меняй и там.

## Примеры строк

```json
{"level":"debug","time":"2026-12-06T11:48:33.813Z","context":"LeadService","leadId":5,"attempt":2,"msg":"Bitrix request sent"}
{"level":"info","time":"2026-12-06T11:48:33.813Z","context":"LeadService","leadId":5,"email":"i***@gmail.com","phone":"+375*******67","name":"I*** P***","msg":"Lead saved"}
{"level":"warn","time":"2026-12-06T11:48:33.813Z","context":"LeadService","leadId":5,"retryInMs":3000,"msg":"Bitrix rate limited"}
{"level":"error","time":"2026-12-06T11:48:33.813Z","context":"LeadService","err":{"type":"AxiosError","message":"Request failed with status code 502","stack":"AxiosError: Request failed with status code 502\n    at …","code":"ERR_BAD_RESPONSE"},"leadId":5,"msg":"Lead not delivered to Bitrix"}
{"level":"fatal","time":"2026-12-06T11:48:33.814Z","context":"LeadService","err":{"type":"Error","message":"connect ECONNREFUSED 127.0.0.1:5432","stack":"Error: connect ECONNREFUSED 127.0.0.1:5432\n    at …"},"msg":"Database unavailable"}
```

HTTP — одна строка на запрос, без тел, заголовков, cookie и query. Уровень: 5xx — `error` с `err`,
4xx — `warn`, `/health` — `debug`, прочее — `info`. Записи внутри запроса несут `requestId`:

```json
{
  "level": "info",
  "time": "2026-12-06T11:48:33.818Z",
  "context": "HTTP",
  "requestId": "b1c2",
  "method": "GET",
  "path": "/leads/7",
  "status": 200,
  "durationMs": 12,
  "msg": "Request completed"
}
```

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
