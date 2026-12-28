import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import astro from 'eslint-plugin-astro';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      'dist/',
      '.astro/',
      'node_modules/',
      'docs/',
      'playwright-report/',
      'test-results/',
      '.hallmark/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...astro.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      // 一律用 textContent 建 DOM，不用 innerHTML，避免 XSS。
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: '請用 textContent 或 DOM API。' },
        { property: 'outerHTML', message: '請用 textContent 或 DOM API。' },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.property.name='insertAdjacentHTML']", message: '請用 DOM API。' },
      ],
    },
  },
  {
    // 智能客服和它的後端：參數超過三個就用一個具名的物件（docs/code-style.md）。
    files: [
      'src/lib/assistant/**',
      'src/scripts/assistant*.ts',
      'src/scripts/assistant-*/**',
      'worker/src/**',
    ],
    rules: { 'max-params': ['error', 3] },
  },
);
