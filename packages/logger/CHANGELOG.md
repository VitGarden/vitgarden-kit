# @vitgarden-dev/logger

## 1.2.0

### Minor Changes

- 2314f6a: `/next`: ошибка Next `The router state header was sent but could not be parsed.` (битый заголовок `next-router-state-tree` от ботов и сканеров) пишется на `warn`, а не на `error` — и из `console.error`, и из `onRequestError`. Остальные ошибки — по-прежнему `error`.

## 1.1.0

### Minor Changes

- 9743bb4: HTTP-строка с ответом 404 или 405 пишется на `debug`, а не на `warn`: это почти всегда сканеры, при уровне `info` их больше не видно. Остальные 4xx — по-прежнему `warn`.

## 1.0.1

### Patch Changes

- 01bc3eb: Первая публикация на npm: номер 1.0.0 занят неудавшейся staged-публикацией.
