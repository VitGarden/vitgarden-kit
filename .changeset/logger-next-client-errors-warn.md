---
'@vitgarden-dev/logger': minor
---

`/next`: ошибка Next `The router state header was sent but could not be parsed.` (битый заголовок `next-router-state-tree` от ботов и сканеров) пишется на `warn`, а не на `error` — и из `console.error`, и из `onRequestError`. Остальные ошибки — по-прежнему `error`.
