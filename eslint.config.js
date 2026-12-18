import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import { createRequire } from 'module';

var require = createRequire(import.meta.url);
var module = { exports: {} };

export default [
  {
    ignores: [
      'dist/**/*',
      'node_modules/**/*',
      // The live app in konnects/ has its own eslint config (run `npm run lint` there).
      // This root config lints only firestore.rules, storage.rules and the support portal.
      'konnects/**/*',
      'bin/**/*',
      // Partial rule snippets that are appended to a full ruleset at deploy time. They are
      // not standalone rule files, so the Firestore rules parser cannot read them.
      '**/*.support.rules'
    ]
  },
  {
    files: ['firestore.rules', 'storage.rules'],
    ...firebaseRulesPlugin.configs['flat/recommended']
  },
  {
    files: ['firestore.rules', 'storage.rules'],
    rules: {
      // Rules are OR'd across overlapping `match` blocks, so declaring a collection twice
      // is valid and intentional here: the support-agent section adds narrower matches for
      // collections it only has partial access to. Flag it, but don't fail the build.
      '@firebase/security-rules/no-redundant-matches': 'warn'
    }
  },
  {
    files: ['support-portal/src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: {
          jsx: true
        }
      }
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      '@typescript-eslint': tsPlugin
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  }
];
