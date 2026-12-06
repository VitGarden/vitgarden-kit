import { builtinModules } from 'node:module'

import simpleImportSort from 'eslint-plugin-simple-import-sort'

import { logMessage } from './log-message.js'

// Правила, общие для всех пресетов. Плагин @typescript-eslint регистрирует пресет:
// у next он свой внутри eslint-config-next, и второй экземпляр сломал бы конфиг.
export const conventions = {
  name: 'vitgarden/conventions',
  plugins: { 'simple-import-sort': simpleImportSort, vitgarden: { rules: { 'log-message': logMessage } } },
  rules: {
    'vitgarden/log-message': 'error',
    'no-console': 'warn',
    'no-unused-vars': 'off',
    '@typescript-eslint/no-unused-vars': 'error',
    '@typescript-eslint/no-explicit-any': 'error',
    semi: ['error', 'never'],
    'space-before-function-paren': ['error', { named: 'never', anonymous: 'always', asyncArrow: 'always' }],
    'sort-imports': 'off',
    'simple-import-sort/imports': [
      'warn',
      {
        groups: [
          // \u0000 — так simple-import-sort помечает `import type`.
          [`^node:`, `^(${builtinModules.join('|')})(/.*)?\\u0000?$`],
          ['^react', '^redux', '^@?\\w'],
          ['^@/'],
          ['^#'],
          ['^\\.\\.(?!/?$)', '^\\.\\./?$'],
          ['^\\./(?=.*/)(?!/?$)', '^\\.(?!/?$)', '^\\./?$'],
          ['^.+\\.s?css$'],
        ],
      },
    ],
    // Ядровое indent переполняет стек на вложенных JSX-фрагментах; отступы в JSX ведёт Prettier.
    // offsetTernaryExpressions — отступ внутри ветки тернарного оператора, как ставит Prettier.
    indent: [
      'error',
      2,
      {
        SwitchCase: 1,
        offsetTernaryExpressions: true,
        ignoredNodes: [
          // Имя поля после декоратора без точки с запятой indent считает продолжением декоратора.
          'PropertyDefinition[decorators.length>0] > .key',
          // Объект-аргумент вызова в ветке тернарного оператора Prettier сдвигает ещё на уровень.
          'ConditionalExpression > :matches(CallExpression, NewExpression) > ObjectExpression',
          'JSXElement',
          'JSXElement > *',
          'JSXAttribute',
          'JSXIdentifier',
          'JSXNamespacedName',
          'JSXMemberExpression',
          'JSXSpreadAttribute',
          'JSXExpressionContainer',
          'JSXOpeningElement',
          'JSXClosingElement',
          'JSXFragment',
          'JSXOpeningFragment',
          'JSXClosingFragment',
          'JSXText',
          'JSXEmptyExpression',
          'JSXSpreadChild',
        ],
      },
    ],
  },
}
