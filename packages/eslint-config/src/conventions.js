import { builtinModules } from 'node:module'

import simpleImportSort from 'eslint-plugin-simple-import-sort'

// Правила, общие для всех пресетов. Плагин @typescript-eslint регистрирует пресет:
// у next он свой внутри eslint-config-next, и второй экземпляр сломал бы конфиг.
export const conventions = {
  name: 'vitgarden/conventions',
  plugins: { 'simple-import-sort': simpleImportSort },
  rules: {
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
          [`^node:`, `^(${builtinModules.join('|')})(/|$)`],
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
    indent: [
      'error',
      2,
      {
        SwitchCase: 1,
        ignoredNodes: [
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
