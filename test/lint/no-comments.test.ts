import { RuleTester, type Rule } from 'eslint';
import { describe, it } from 'vitest';
import { noComments } from '../../eslint-rules/no-comments.js';

RuleTester.describe = describe;
RuleTester.it = it;

const rule: Rule.RuleModule = { ...noComments, meta: { ...noComments.meta, type: 'problem' } };

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2023, sourceType: 'module' } });
const error = { messageId: 'comment' };

tester.run('no-comments', rule, {
  valid: ['const total = 1;', 'const url = "https://example.com/a//b";', 'const pattern = /\\/\\*/;'],
  invalid: [
    { code: '// note\nconst a = 1;', errors: [error] },
    { code: '/* block */ const a = 1;', errors: [error] },
    { code: '/** jsdoc */\nfunction f() {}', errors: [error] },
    { code: '// eslint-disable-next-line\nconst a = 1;', errors: [error] },
    { code: '// @ts-ignore\nconst a = 1;', errors: [error] },
    { code: '// @ts-expect-error\nconst a = 1;', errors: [error] },
    { code: 'const a = 1; /* one */ /* two */', errors: [error, error] },
  ],
});
