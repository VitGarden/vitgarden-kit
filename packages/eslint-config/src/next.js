import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'

import { conventions } from './conventions.js'

export default [
  ...nextVitals,
  ...nextTs,
  conventions,
  {
    name: 'vitgarden/next',
    rules: {
      'import/order': 'off',
      'import/newline-after-import': ['error', { count: 1 }],
    },
  },
]
