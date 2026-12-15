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
    files: ['src/core/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['@forge/*', 'zod', 'react', '../*'], message: 'The core is pure: no I/O, frameworks or shell imports.' }] },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[object.name='Date'][property.name='now']", message: 'The core takes the date as input.' },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: 'The core takes the date as input.' },
        { selector: "MemberExpression[object.name='Math'][property.name='random']", message: 'The core is deterministic.' },
      ],
    },
  },
  {
    files: ['eslint.config.js', 'eslint-rules/**'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
