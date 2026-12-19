import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { matchJql, matchTerms, maxMatchResults, maxMatchTerms, rankMatches, type MatchCandidate } from '../../src/core/matches';
import { toIssueKey, type IssueKey } from '../../src/core/types';

const mustKey = (value: string): IssueKey => {
  const key = toIssueKey(value);
  if (key === null) {
    throw new Error(`Invalid test key: ${value}`);
  }
  return key;
};

const candidate = (overrides: Partial<Omit<MatchCandidate, 'key'>> & { readonly key: string; readonly project: string; readonly summary: string }): MatchCandidate => ({
  status: 'Open',
  statusCategory: 'not-started',
  issueType: 'Task',
  updated: '2026-12-01T00:00:00.000Z',
  parent: null,
  ...overrides,
  key: mustKey(overrides.key),
});

describe('matchTerms', () => {
  it('extracts lowercase alphanumeric tokens without stop words and caps the count', () => {
    expect(matchTerms('Fix webhook retry backoff for Stripe billing invoices and PDF export timeouts')).toEqual([
      'webhook',
      'retry',
      'backoff',
      'stripe',
      'billing',
      'invoices',
    ]);
    expect(matchTerms('Add "quoted" — v2\\auth!')).toEqual(['quoted', 'auth']);
    expect(matchTerms('Fix the bug and update it')).toEqual([]);
  });

  it('produces at most maxMatchTerms safe alphanumeric tokens', () => {
    fc.assert(
      fc.property(fc.string(), (summary) => {
        const terms = matchTerms(summary);
        expect(terms.length).toBeLessThanOrEqual(maxMatchTerms);
        expect(new Set(terms).size).toBe(terms.length);
        for (const term of terms) {
          expect(term).toMatch(/^[a-z0-9]{3,}$/);
        }
      }),
    );
  });
});

describe('matchJql', () => {
  it('builds a safe query excluding the target ticket', () => {
    expect(matchJql(mustKey('TD-131'), ['webhook', 'retry'])).toBe(
      'key != TD-131 AND (summary ~ "webhook" OR summary ~ "retry") ORDER BY updated DESC',
    );
    expect(matchJql(mustKey('TD-131'), [])).toBeNull();
  });
});

describe('rankMatches', () => {
  const target = {
    key: mustKey('TD-131'),
    project: 'TD',
    summary: 'Migrate legacy webhook retry worker',
    links: [mustKey('OPS-9')],
  };

  it('ranks linked issues first, labels scopes, deduplicates and excludes self', () => {
    const hits = rankMatches(
      target,
      [
        candidate({ key: 'TD-131', project: 'TD', summary: 'Migrate legacy webhook retry worker' }),
        candidate({ key: 'TD-140', project: 'TD', summary: 'Webhook retry queue in cart' }),
        candidate({ key: 'PAY-42', project: 'PAY', summary: 'Legacy webhook retry worker' }),
        candidate({ key: 'PAY-42', project: 'PAY', summary: 'Legacy webhook retry worker' }),
        candidate({ key: 'TD-200', project: 'TD', summary: 'Legacy webhook retry worker' }),
        candidate({ key: 'OPS-9', project: 'OPS', summary: 'Alerting dashboard' }),
        candidate({ key: 'DOC-1', project: 'DOC', summary: 'Unrelated onboarding guide' }),
      ],
      new Set([mustKey('TD-140')]),
    );
    expect(hits.map((each) => [each.key, each.scope, each.alreadyLinked])).toEqual([
      ['OPS-9', 'other-project', true],
      ['PAY-42', 'other-project', false],
      ['TD-200', 'same-project', false],
      ['TD-140', 'in-cart', false],
    ]);
  });

  it('matches stemmed inflections while ranking exact matches ahead', () => {
    const hits = rankMatches(
      { key: mustKey('TD-131'), project: 'TD', summary: 'Retire legacy webhook retry', links: [] },
      [
        candidate({ key: 'PAY-1', project: 'PAY', summary: 'Remove legacy webhooks and retries' }),
        candidate({ key: 'PAY-2', project: 'PAY', summary: 'Retire legacy webhook retry' }),
      ],
      new Set(),
    );
    expect(hits.map((each) => each.key)).toEqual(['PAY-2', 'PAY-1']);
    expect(hits[1]?.matchedTerms).toEqual(['retire', 'legacy', 'webhook', 'retry'].filter((term) => term !== 'retire'));
  });

  it('never returns the target ticket itself or more than the limit', () => {
    const keyArb = fc
      .tuple(fc.constantFrom('TD', 'PAY', 'OPS'), fc.integer({ min: 1, max: 30 }))
      .map(([project, n]) => ({ project, key: mustKey(`${project}-${String(n)}`) }));
    const candidateArb = fc
      .record({
        ref: keyArb,
        summary: fc.constantFrom('webhook retry worker', 'legacy billing job', 'unrelated page'),
        updated: fc.constantFrom('2026-10-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      })
      .map(({ ref, summary, updated }) => candidate({ key: ref.key, project: ref.project, summary, updated }));
    fc.assert(
      fc.property(fc.array(candidateArb, { maxLength: 40 }), (candidates) => {
        const hits = rankMatches(target, candidates, new Set());
        expect(hits.length).toBeLessThanOrEqual(maxMatchResults);
        expect(hits.some((hit) => hit.key === target.key)).toBe(false);
        expect(new Set(hits.map((hit) => hit.key)).size).toBe(hits.length);
      }),
    );
  });
});
