import node from '@vitgarden-dev/eslint-config/node'

export default [
  ...node,
  // CLI пишет в терминал намеренно.
  { files: ['packages/release/**'], rules: { 'no-console': 'off' } },
]
