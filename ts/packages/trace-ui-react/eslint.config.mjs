// @agent/trace-ui-react — package-level ESLint config.
//
// Enforces the boundary: this package must not import app-layer modules.
// Intent is to keep trace-ui-react publishable and free of app secrets.
//
// NOTE: not wired into ci.yml (the contract is still settling — component
// migration is in progress). Run locally with: npm run lint -w trace-ui-react.
// Re-propose for CI once Phase 2 migration is complete.

import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            // No app-layer imports: @/ resolves to asteroids/src, which has
            // auth, billing, Prisma, and Next.js server actions.
            {group: ['@/*'], message: 'Packages must not import from the app layer (@/).'},
            // No direct DB access.
            {group: ['ast-db', 'ast-db/*'], message: 'Packages must not import ast-db.'},
            // No auth module.
            {group: ['web-auth', 'web-auth/*'], message: 'Packages must not import web-auth.'},
            // No Next.js navigation — use callback props instead.
            {
              group: ['next/navigation', 'next/navigation/*'],
              message:
                'Packages must not use next/navigation. Accept router callbacks as props instead.',
            },
            // No Next.js server actions — inject them from the app layer.
            {
              group: ['next/server', 'next/server/*'],
              message: 'Packages must not use next/server. Wire server actions via props.',
            },
          ],
        },
      ],
    },
  },
];
