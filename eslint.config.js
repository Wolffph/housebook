import js from '@eslint/js';
import globals from 'globals';

/** Layers, bottom to top. A file may import from its own layer and from the ones below it. */
const UPPER_LAYERS = ['**/ui/*', '**/sheets/*', '**/pages/*', '**/router.js', '**/events.js'];
const noImportsFrom = patterns => ({
  'no-restricted-imports': [
    'error',
    { patterns: [{ group: patterns, message: 'Lower layers must not know the UI.' }] },
  ],
});

export default [
  { ignores: ['build/', 'node_modules/', '.claude/worktrees/'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: 'module' },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-shadow': 'error',
      'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-var': 'error',
      'object-shorthand': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
      'prefer-template': 'error',
    },
  },
  { files: ['frontend/js/**'], languageOptions: { globals: globals.browser } },
  { files: ['frontend/js/{core,model}/**'], rules: noImportsFrom(UPPER_LAYERS) },
  { files: ['frontend/sw.js'], languageOptions: { globals: globals.serviceworker } },
];
