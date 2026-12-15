import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import { localPlugin } from './eslint-rules/no-comments.js';

export default tseslint.config(
  { ignores: ['node_modules', '.forge', 'coverage'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
    plugins: { local: localPlugin },
    rules: {
      'local/no-comments': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  {
    files: ['eslint.config.js', 'eslint-rules/**'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
