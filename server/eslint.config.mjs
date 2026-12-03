// The API is plain JavaScript modules run by a Cloudflare Worker (server/standalone/worker.mjs).
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['**/dist/**', '**/.wrangler/**', '**/node_modules/**', 'lib/wolfguard/threat-seed.mjs'] },
  js.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.serviceworker, ...globals.node, FixedLengthStream: 'readonly' } },
    // Control characters are removed on purpose from untrusted text.
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }], 'no-control-regex': 'off' }
  }
];
