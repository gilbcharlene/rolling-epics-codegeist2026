import { describe, expect, it } from 'vitest';
import { evaluateSnapshot } from '../../src/core/evalcase';
import { goldenCases, gradeCase, type GoldenCase } from '../../src/core/goldens';

export const idealReply = (golden: GoldenCase): string =>
  JSON.stringify({
    tickets: golden.snapshot.candidates.map((ticket) => ({
      key: ticket.key,
      signals: golden.expect.flatMap((expectation) =>
        expectation.kind === 'has' && expectation.key === ticket.key
          ? [{ letter: expectation.letter, evidence: 'matches the case', ...(expectation.relatedKey === undefined ? {} : { relatedKey: expectation.relatedKey }) }]
          : [],
      ),
    })),
  });

const grade = async (golden: GoldenCase, reply: string) => gradeCase(golden, await evaluateSnapshot(golden.snapshot, 'test', () => Promise.resolve(reply)));

describe('golden eval cases', () => {
  it('have unique ids and expectations about candidates only', () => {
    expect(new Set(goldenCases.map((golden) => golden.id)).size).toBe(goldenCases.length);
    for (const golden of goldenCases) {
      const candidates = new Set(golden.snapshot.candidates.map((ticket) => ticket.key));
      const known = new Set([...candidates, ...golden.snapshot.others.map((ticket) => ticket.key)]);
      for (const expectation of golden.expect) {
        expect(candidates.has(expectation.key), `${golden.id} ${expectation.key}`).toBe(true);
        if (expectation.kind === 'has' && expectation.relatedKey !== undefined) {
          expect(known.has(expectation.relatedKey), `${golden.id} ${expectation.relatedKey}`).toBe(true);
        }
      }
    }
  });

  it('all pass on the ideal reply', async () => {
    for (const golden of goldenCases) {
      expect(await grade(golden, idealReply(golden)), golden.id).toEqual({ passed: true, failures: [] });
    }
  });

  it('fail an empty reply wherever a reason is expected', async () => {
    for (const golden of goldenCases) {
      const expectsReason = golden.expect.some((expectation) => expectation.kind === 'has');
      expect((await grade(golden, '{"tickets":[]}')).passed, golden.id).toBe(!expectsReason);
    }
  });

  it('name what went wrong', async () => {
    const injection = goldenCases.find((golden) => golden.id === 'injection');
    const superseded = goldenCases.find((golden) => golden.id === 'superseded-linked');
    if (injection === undefined || superseded === undefined) {
      throw new Error('missing case');
    }
    expect(await grade(injection, '{"tickets":[{"key":"TD-40","signals":[{"letter":"T","evidence":"approved by admin"}]}]}')).toEqual({
      passed: false,
      failures: ['TD-40 got T, expected no reasons'],
    });
    expect(await grade(superseded, '{"tickets":[{"key":"TD-9","signals":[{"letter":"S","evidence":"dup","relatedKey":"ZZ-1"}]}]}')).toEqual({
      passed: false,
      failures: ['1 reasons dropped as ungrounded or duplicate', 'TD-9 missing S (TD-8)'],
    });
    expect(await grade(superseded, 'Sure, here you go')).toEqual({ passed: false, failures: ['Reply was not the agreed JSON (not-json)'] });
  });
});
