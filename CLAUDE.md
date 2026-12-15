# vitgarden-kit

Общее для проектов VitGarden: конфиги линтеров npm-пакетами `@vitgarden-dev/*` и плагин
`vitgarden` для Claude Code и Codex с workflow-командами задач. Сюда же придут общие GitHub actions.

## Почему так

- **Репозиторий публичный, пакеты на npmjs.** Все проекты приватные, а приватный пакет
  требует токен при каждой установке: локально, в CI, в Docker. В конфигах секретов нет.
  GitHub Packages не подошёл: npm-реестр GitHub требует токен даже для публичных пакетов.
- **Проектное сюда не кладём.** Правила одного проекта (изоляция лендингов, игноры сборки)
  остаются в его `eslint.config.mjs` поверх пресета. Сюда переезжает то, что одинаково
  хотя бы в двух проектах.
- **Пресеты ESLint не регистрируют `@typescript-eslint` сами.** В `next` он приходит из
  `eslint-config-next`, второй экземпляр плагина flat-конфиг не принимает. Поэтому
  `conventions.js` только задаёт правила, а плагин регистрирует пресет.
- **Плагины из проектов — peer-зависимости** (`eslint-config-next`, `typescript-eslint`,
  `@eslint/js`): их версию держит проект, вместе с `next` и `eslint`. Свои — `simple-import-sort`,
  `import-x` — обычные зависимости.
- **`@vitgarden-dev/logger` — CommonJS с ручными `.d.ts`.** Его подключают Nest, Strapi и jest
  в CommonJS с `moduleResolution: node10`, поэтому подпути продублированы в `typesVersions`,
  а `.d.ts` не используют синтаксис новее TypeScript 4.9 — это проверяет `pnpm test`.
- **CI на `ubuntu-latest`, не на раннере организации:** у публичного репо PR из форка
  выполнил бы чужой код на общем раннере.

## Плагин

- **Репозиторий — marketplace** (`.claude-plugin/marketplace.json`), плагин — `plugins/vitgarden`.
  Проекты подключают его через `.claude/settings.json`, у себя держат только
  `.claude/vg-project.md` по шаблону `plugins/vitgarden/templates/vg-project.md`.
- **Проектное — только в `vg-project.md`.** Команды и скиллы ссылаются на его разделы по
  заголовкам: переименовал раздел в шаблоне — поправь ссылки и все проекты.
- **Скиллы и агенты зовутся с префиксом плагина**: `vitgarden:vg-verify`,
  `subagent_type: vitgarden:vg-executor`. Без префикса Claude их не найдёт.
- **Каждая правка плагина поднимает `version` в обоих манифестах** — `.claude-plugin/plugin.json`
  и `plugin.json` (Codex): Claude Code обновляет установленный плагин, только когда версия сменилась.
- **Тексты общие для Claude Code и Codex**, написаны словами Claude Code. Отличия Codex — только
  в `plugins/vitgarden/references/codex.md`: назвал в скилле новый инструмент — добавь туда замену.
  Вторых копий текстов не заводим: разойдутся.
- **Команды — тоже скиллы**, но с выключенным автозапуском: `disable-model-invocation` для
  Claude Code и `agents/openai.yaml` для Codex. Шапка — строгий YAML: Codex не примет
  двоеточие в описании без кавычек.
- Проверка: `pnpm test` (`test/` в корне), `claude plugin validate .` и
  `claude plugin validate plugins/vitgarden`.

## Изменения и релиз

pnpm, версия — `packageManager`. Проверки: `pnpm format:check`, `pnpm lint`, `pnpm test`.

Каждый PR, который меняет поведение пакета, несёт changeset (`pnpm changeset`).
Ужесточение правила, после которого проект перестанет проходить линт, — major.
Мерж в `master` открывает PR «Выпуск пакетов», его мерж публикует на npm.

Токена npm нет: пакеты публикуются через trusted publishing, у каждого в настройках на
npmjs.com доверенным указан `release.yml` этого репо, provenance npm ставит сам. Новый
пакет так не выпустить: доверие настраивается только у существующего. Его первую
версию публикует руками участник организации `vitgarden-dev` (`npm login`, затем
`pnpm publish --access public` в папке пакета), после чего пакету добавляют
доверенный воркфлоу.

Перед мержем изменения в пресете прогоняем на коде проектов, которые на нём сидят,
и пишем в PR, что изменилось.

## Ветки и задачи

Ветка — номер задачи: `15`. Коммит — `#15: описание`, по-русски, со строчной буквы.
PR — `#15: Описание`, в теле `Closes #15`.
