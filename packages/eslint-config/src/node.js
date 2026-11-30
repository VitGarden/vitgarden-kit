import js from '@eslint/js'
import importX from 'eslint-plugin-import-x'
import globals from 'globals'
import tseslint from 'typescript-eslint'

import { conventions } from './conventions.js'

export default [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  conventions,
  {
    name: 'vitgarden/node',
    languageOptions: { globals: globals.node },
    plugins: { 'import-x': importX },
    rules: {
      'import-x/newline-after-import': ['error', { count: 1 }],
    },
  },
]
