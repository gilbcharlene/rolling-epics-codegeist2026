import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  describeFormula,
  evaluate,
  formatFormula,
  formulaFor,
  parseFormula,
  presets,
  type Formula,
} from '../../src/core/eligibility';
import { formulaArb } from './arbitraries';

describe('weeding eligibility formulas', () => {
  it('ships the documented presets', () => {
    expect(formatFormula(presets.bug)).toBe('X / 1 / MUSTIE');
    expect(formatFormula(presets.story)).toBe('4 / 2 / MUSTIE');
    expect(formatFormula(presets.task)).toBe('X / 2 / MUSTIE');
    expect(formatFormula(presets.spike)).toBe('1 / 1 / T, I');
    expect(formatFormula(presets.fallback)).toBe('X / 2 / MUSTIE');
  });

  it('describes formulas in plain words', () => {
    expect(describeFormula(presets.bug)).toBe('No limit · 1 period · All MUSTIE');
    expect(describeFormula(presets.story)).toBe('4 periods · 2 periods · All MUSTIE');
    expect(describeFormula(presets.spike)).toBe('1 period · 1 period · T, I');
  });

  it('round-trips through text', () => {
    fc.assert(fc.property(formulaArb, (formula) => { expect(parseFormula(formatFormula(formula))).toEqual(formula); }));
  });

  it('rejects malformed text', () => {
    expect(parseFormula('0 / 1 / MUSTIE')).toBeNull();
    expect(parseFormula('X / 1')).toBeNull();
    expect(parseFormula('X / 1 / Q')).toBeNull();
    expect(parseFormula('X / 1.5 / MUSTIE')).toBeNull();
  });

  it('picks presets by issue type and lets overrides win', () => {
    expect(formulaFor('Bug', {})).toBe(presets.bug);
    expect(formulaFor(' spike ', {})).toBe(presets.spike);
    expect(formulaFor('Chore', {})).toBe(presets.fallback);
    const custom: Formula = presets.spike;
    expect(formulaFor('Bug', { bug: custom })).toBe(custom);
  });
});

describe('INV-7: evaluation is monotonic', () => {
  it('never drops a flag as a ticket gets older or more stale', () => {
    fc.assert(
      fc.property(formulaArb, fc.nat(10), fc.nat(10), fc.nat(5), fc.nat(5), (formula, age, untouched, older, staler) => {
        const before = evaluate(formula, { agePeriods: age, untouchedPeriods: untouched });
        const after = evaluate(formula, { agePeriods: age + older, untouchedPeriods: untouched + staler });
        expect(!before.eligible || after.eligible).toBe(true);
        expect(!before.tooOld || after.tooOld).toBe(true);
        expect(!before.stale || after.stale).toBe(true);
      }),
    );
  });
});
