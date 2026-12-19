import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { maxDecisions, parseDecisions, previewText } from '../../src/core/agent';

const keyArb = fc.tuple(fc.constantFrom('TD', 'MOBL', 'A1'), fc.integer({ min: 1, max: 9999 })).map(([project, n]) => `${project}-${String(n)}`);
const choiceArb = fc.constantFrom('weed', 'roll-over', 'stay');

describe('parseDecisions', () => {
  it('reads a weed with the reason the user gave', () => {
    expect(parseDecisions('TD-1=weed trivial, TD-2=weed-Irrelevant, TD-3: weed as superseded')).toEqual({
      kind: 'parsed',
      pairs: [
        { key: 'TD-1', choice: 'weed:T' },
        { key: 'TD-2', choice: 'weed:I' },
        { key: 'TD-3', choice: 'weed:S' },
      ],
    });
    expect(parseDecisions('TD-1=weed boring').kind).toBe('invalid');
  });

  it('reads optional target keys for superseded and elsewhere only', () => {
    expect(
      parseDecisions('TD-1=weed-superseded:PAY-42, TD-2=weed-elsewhere-OPS-9, TD-3=weed as elsewhere doc-7, TD-4=weed-superseded pay-10'),
    ).toEqual({
      kind: 'parsed',
      pairs: [
        { key: 'TD-1', choice: 'weed:S', target: 'PAY-42' },
        { key: 'TD-2', choice: 'weed:E', target: 'OPS-9' },
        { key: 'TD-3', choice: 'weed:E', target: 'DOC-7' },
        { key: 'TD-4', choice: 'weed:S', target: 'PAY-10' },
      ],
    });
    expect(parseDecisions('TD-1=weed-trivial:PAY-42').kind).toBe('invalid');
    expect(parseDecisions('TD-1=weed-superseded:nope').kind).toBe('invalid');
    expect(parseDecisions('TD-1=weed-superseded:TD-1')).toEqual({ kind: 'invalid', problems: ["TD-1 can't point to itself."] });
    expect(parseDecisions('TD-1=weed-superseded:PAY-42, TD-1=weed-superseded:PAY-43')).toEqual({
      kind: 'invalid',
      problems: ['TD-1 has two different decisions.'],
    });
  });

  it('reads back every well-formed list, whatever the spacing and case', () => {
    fc.assert(
      fc.property(fc.uniqueArray(keyArb, { minLength: 1, maxLength: maxDecisions }), fc.array(choiceArb, { minLength: maxDecisions, maxLength: maxDecisions }), (keys, choices) => {
        const pairs = keys.map((key, index) => ({ key, choice: choices[index] ?? 'weed' }));
        const text = pairs.map((pair) => ` ${pair.key.toLowerCase()} = ${pair.choice.toUpperCase()} `).join(',');
        expect(parseDecisions(text)).toEqual({ kind: 'parsed', pairs });
      }),
    );
  });

  it('never accepts more than the batch limit', () => {
    fc.assert(
      fc.property(fc.uniqueArray(keyArb, { minLength: maxDecisions + 1, maxLength: 30 }), (keys) => {
        expect(parseDecisions(keys.map((key) => `${key}=weed`).join(',')).kind).toBe('invalid');
      }),
    );
  });

  it('accepts synonyms and rejects unknown words, bad keys, conflicts and empty input', () => {
    expect(parseDecisions('TD-1: keep; TD-2=roll over\nTD-3=rollover')).toEqual({
      kind: 'parsed',
      pairs: [
        { key: 'TD-1', choice: 'stay' },
        { key: 'TD-2', choice: 'roll-over' },
        { key: 'TD-3', choice: 'roll-over' },
      ],
    });
    expect(parseDecisions('TD-1=delete')).toEqual({ kind: 'invalid', problems: ['"TD-1=delete" needs weed, weed-<reason>, roll-over or stay.'] });
    expect(parseDecisions('weed TD-1')).toMatchObject({ kind: 'invalid' });
    expect(parseDecisions('TD-1=weed, TD-1=stay')).toEqual({ kind: 'invalid', problems: ['TD-1 has two different decisions.'] });
    expect(parseDecisions(' , ')).toEqual({ kind: 'invalid', problems: ['No decisions given.'] });
  });
});

describe('previewText', () => {
  it('states the counts and what happens to each ticket', () => {
    expect(
      previewText([
        { key: 'TD-131', summary: 'Remove v1 webhooks', choice: 'weed', reason: 'Superseded', nextName: 'Tech Debt — Q1 2027' },
        { key: 'TD-129', summary: 'Drop legacy table', choice: 'weed', reason: 'Superseded', nextName: 'Tech Debt — Q1 2027' },
        { key: 'TD-140', summary: 'Pin image', choice: 'roll-over', reason: null, nextName: 'Tech Debt — Q1 2027' },
      ]),
    ).toBe(
      [
        'Weed 2, Roll over 1?',
        'TD-131 Remove v1 webhooks: closes as Superseded, with a comment and a weeded label.',
        'TD-129 Drop legacy table: closes as Superseded, with a comment and a weeded label.',
        'TD-140 Pin image: moves to Tech Debt — Q1 2027, with a comment.',
      ].join('\n'),
    );
  });
});
