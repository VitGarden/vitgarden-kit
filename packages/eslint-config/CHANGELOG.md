# @vitgarden-dev/eslint-config

## 1.1.1

### Patch Changes

- f5e45c3: `indent` не спорит с Prettier на полях класса с декоратором и на объекте-аргументе вызова в ветке тернарного оператора.

## 1.1.0

### Minor Changes

- c6d162b: Пресет `node` объявляет глобальные переменные Node: `process` и `console` в `.js` и `.mjs` больше не считаются неопределёнными.

### Patch Changes

- a8e46c8: `indent` принимает отступы тернарного оператора в форме Prettier, а встроенные модули Node в `import type` стоят в первой группе импортов.
