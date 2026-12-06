import node from '@vitgarden-dev/eslint-config/node'

export default [
  ...node,
  // CLI пишет в терминал намеренно.
  { files: ['packages/release/**'], rules: { 'no-console': 'off' } },
  // Логгер — CommonJS: его подключают Nest, Strapi и jest без ESM.
  {
    files: ['packages/logger/**/*.js'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  // Тесты логгера пишут подстановки и переменные в msg нарочно — проверяют, что вызов не падает.
  { files: ['packages/logger/test/**'], rules: { 'vitgarden/log-message': 'off' } },
]
