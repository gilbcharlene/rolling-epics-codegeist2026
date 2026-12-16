import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildPrompt } from '../../src/core/prompt';
import { child, key } from './fixtures';

describe('prompt fairness (EV-4)', () => {
  it('never depends on who reported the ticket', () => {
    fc.assert(
      fc.property(fc.string(), fc.boolean(), fc.string(), fc.boolean(), (first, firstActive, second, secondActive) => {
        const ticket = child({ key: key('TD-1') });
        const left = buildPrompt([{ ...ticket, reporter: { accountId: first, active: firstActive } }], []);
        const right = buildPrompt([{ ...ticket, reporter: { accountId: second, active: secondActive } }], []);
        expect(left).toEqual(right);
      }),
    );
  });
});
