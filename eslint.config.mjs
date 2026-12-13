import vitals from 'eslint-config-next/core-web-vitals'
import ts from 'eslint-config-next/typescript'

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'drizzle/**', 'coverage/**', 'playwright-report/**', 'test-results/**', 'e2e/.tmp/**', 'public/sw.js', 'mobile/node_modules/**', 'mobile/ios/**', 'mobile/www/**', '.local-out/**', 'mobile/android/**/build/**', 'mobile/android/app/src/main/assets/**', 'scripts/.*'] },
  ...vitals,
  ...ts,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // the page runs over plain http on a LAN too, where crypto.randomUUID does not exist (#29)
    files: ['src/app/**/*.tsx', 'src/components/**/*.tsx', 'src/lib/client/**/*.ts'],
    ignores: ['src/lib/client/uuid.ts'],
    rules: {
      'no-restricted-properties': ['error', { object: 'crypto', property: 'randomUUID', message: 'Use uuid() from @/lib/client/uuid: randomUUID is missing outside secure contexts.' }],
    },
  },
]

export default config
