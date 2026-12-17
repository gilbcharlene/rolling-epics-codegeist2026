import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formulaFor } from '../../src/core/eligibility';
import { mergeSignals, ruleSignals } from '../../src/core/mustie';
import { dayOf, periodIndexOf } from '../../src/core/period';
import { assess, noteOf, rolloverEvidence, type RecommendContext } from '../../src/core/recommend';
import type { Cadence, Day, IssueKey, OpenTicket, PeriodIndex, Signal, Ticket } from '../../src/core/types';
import { cadenceArb, dayArb, openTicketArb } from './arbitraries';

const quarterly: Cadence = { kind: 'quarterly' };
const today = dayOf(2027, 1, 2);
const reviewed = (periodIndexOf(quarterly, today) - 1) as PeriodIndex;
const key = (value: string): IssueKey => value as IssueKey;

const ticket = (overrides: Partial<OpenTicket>): OpenTicket => ({
  key: key('TD-1'),
  issueType: 'Story',
  bucket: 'not-started',
  summary: 'Cache search results',
  description: 'Acceptance criteria: results return in under 1 s.',
  estimate: 3,
  created: dayOf(2026, 9, 1),
  updated: dayOf(2026, 12, 1),
  lowestPriority: false,
  sprintEnd: null,
  votes: 0,
  watchers: 2,
  labels: [],
  links: [],
  duplicates: [],
  reporter: { accountId: 'reporter', active: true },
  ...overrides,
});

const context = (overrides: Partial<RecommendContext> = {}): RecommendContext => ({
  cadence: quarterly,
  reviewed,
  today,
  windowCloses: (today + 13) as Day,
  overrides: {},
  snapshot: new Map(),
  history: new Map(),
  agentSignals: new Map(),
  ...overrides,
});

const letters = (signals: readonly Signal[]): readonly string[] => signals.map((signal) => signal.letter);

describe('recommendations', () => {
  it('weeds on the most specific reason, with untouched last', () => {
    const agent = new Map([[key('TD-1'), [{ letter: 'T' as const, source: 'agent' as const, evidence: 'vague summary' }]]]);
    const result = assess(ticket({ issueType: 'Bug', description: '', estimate: null, created: dayOf(2026, 3, 1), updated: dayOf(2026, 4, 1) }), context({ agentSignals: agent }));
    expect(result.recommended).toMatchObject({ kind: 'weed', reason: { letter: 'T', source: 'agent' } });
  });

  it('weeds a stale bug with no description', () => {
    const result = assess(
      ticket({ issueType: 'Bug', description: '', estimate: null, created: dayOf(2026, 3, 1), updated: dayOf(2026, 4, 1) }),
      context(),
    );
    expect(letters(result.reasons)).toEqual(['U', 'I']);
    expect(result.recommended).toEqual({
      kind: 'weed',
      reason: { letter: 'U', source: 'rule', evidence: 'no description, acceptance criteria or estimate' },
    });
    expect(result.reasons[0]?.evidence).toBe('no description, acceptance criteria or estimate');
  });

  it('keeps a stale ticket that people still vote for or watch', () => {
    const wanted = ticket({ key: key('TD-127'), issueType: 'Bug', updated: dayOf(2026, 6, 1), watchers: 6, votes: 3 });
    const result = assess(wanted, context());
    expect(result.reasons).toEqual([]);
    expect(result.recommended).toEqual({ kind: 'roll-over' });
    expect(result.evidence).toEqual(['Still wanted: 6 watchers, 3 votes.']);
    expect(assess({ ...wanted, watchers: 2, votes: 0 }, context()).recommended.kind).toBe('weed');
    expect(assess({ ...wanted, watchers: 3, votes: 0 }, context()).recommended.kind).toBe('roll-over');
    expect(assess({ ...wanted, watchers: 1, votes: 1 }, context()).evidence).toEqual(['Still wanted: 1 watcher, 1 vote.']);
  });

  it('rolls over a refined story that is still moving', () => {
    const result = assess(ticket({}), context());
    expect(result.reasons).toEqual([]);
    expect(result.recommended).toEqual({ kind: 'roll-over' });
    expect(noteOf(result)).toBe('');
  });

  it('recommends stay only when the sprint ends inside the review window', () => {
    const finishing = assess(ticket({ bucket: 'in-progress', sprintEnd: dayOf(2027, 1, 9) }), context());
    expect(finishing.recommended).toEqual({ kind: 'stay' });
    expect(noteOf(finishing)).toBe('In a sprint ending Jan 9, 2027.');

    const later = assess(ticket({ bucket: 'in-progress', sprintEnd: dayOf(2027, 1, 15) }), context());
    expect(later.recommended).toEqual({ kind: 'roll-over' });
    expect(noteOf(later)).toBe('Active work.');

    const noSprint = assess(ticket({ bucket: 'in-progress' }), context());
    expect(noSprint.recommended).toEqual({ kind: 'roll-over' });
    expect(noteOf(noSprint)).toBe('Active work.');
  });

  it('only checks the letters in the formula', () => {
    const spike = ticket({ issueType: 'Spike', description: '', estimate: null, created: dayOf(2026, 3, 1), updated: dayOf(2026, 10, 1) });
    expect(letters(assess(spike, context()).reasons)).toEqual(['I']);
  });

  it('prefers a superseded reason from the agent', () => {
    const stale = ticket({ issueType: 'Bug', updated: dayOf(2026, 6, 1) });
    const superseded: Signal = { letter: 'S', source: 'agent', evidence: 'same as TD-142', by: key('TD-142') };
    const result = assess(stale, context({ agentSignals: new Map([[stale.key, [superseded]]]) }));
    expect(result.recommended).toEqual({ kind: 'weed', reason: superseded });
  });

  it('protects tickets labeled keep, new tickets and tickets with active links', () => {
    const stale = { issueType: 'Bug', description: '', updated: dayOf(2026, 4, 1), created: dayOf(2026, 3, 1) };
    const kept = assess(ticket({ ...stale, labels: ['Keep'] }), context());
    expect(kept.recommended).toEqual({ kind: 'roll-over' });
    expect(noteOf(kept)).toBe('Labeled keep.');

    const fresh = assess(ticket({ ...stale, created: dayOf(2026, 10, 2), updated: dayOf(2026, 10, 2) }), context());
    expect(noteOf(fresh)).toBe('Created this period.');

    const active = ticket({ key: key('TD-9'), bucket: 'in-progress' });
    const linked = assess(ticket({ ...stale, links: [active.key] }), context({ snapshot: new Map([[active.key, active]]) }));
    expect(linked.recommended).toEqual({ kind: 'roll-over' });
    expect(letters(linked.reasons)).toEqual(['U', 'I']);
    expect(noteOf(linked)).toBe('Linked work is active (TD-9).');

    const duplicate = assess(ticket({ ...stale, links: [active.key], duplicates: [active.key] }), context({ snapshot: new Map([[active.key, active]]) }));
    expect(duplicate.recommended.kind).toBe('weed');
    expect(noteOf(duplicate)).not.toBe('Linked work is active (TD-9).');
  });

  it('cites the rollover count as evidence', () => {
    const current = ticket({ updated: dayOf(2026, 8, 1) });
    const q3 = periodIndexOf(quarterly, dayOf(2026, 8, 1));
    expect(rolloverEvidence(quarterly, current, { count: 1, last: q3 })).toBe(
      'Already rolled over once, at Q3 2026, with no progress since.',
    );
    expect(rolloverEvidence(quarterly, ticket({ updated: dayOf(2026, 11, 1) }), { count: 2, last: q3 })).toBe(
      'Already rolled over twice, at Q3 2026.',
    );
    expect(rolloverEvidence(quarterly, current, undefined)).toBeNull();
  });

  it('ignores agent signals for rule letters and rule signals from the agent', () => {
    const agentUgly: Signal = { letter: 'U', source: 'agent', evidence: 'vague' };
    const ruleMisleading: Signal = { letter: 'M', source: 'rule', evidence: 'old component' };
    expect(mergeSignals([ruleMisleading], [agentUgly], ['M', 'U'])).toEqual([]);
  });
});

const contextArb = fc.record({ cadence: cadenceArb, today: dayArb }).map(({ cadence, today: day }) => ({
  cadence,
  today: day,
  reviewed: (periodIndexOf(cadence, day) - 1) as PeriodIndex,
}));

const snapshotOf = (tickets: readonly Ticket[]): ReadonlyMap<IssueKey, Ticket> =>
  new Map(tickets.map((each) => [each.key, each]));

describe('INV-6: protected tickets are never candidates', () => {
  it('never recommends weeding a ticket labeled keep or created in the reviewed period', () => {
    fc.assert(
      fc.property(
        contextArb.chain((base) =>
          fc.record({ base: fc.constant(base), tickets: fc.array(openTicketArb(base.today), { minLength: 1, maxLength: 8 }) }),
        ),
        ({ base, tickets }) => {
          const snapshot = snapshotOf(tickets);
          for (const each of tickets) {
            const result = assess(each, context({ ...base, windowCloses: (base.today + 14) as Day, snapshot }));
            const keep = each.labels.some((label) => label.toLowerCase() === 'keep');
            const isNew = periodIndexOf(base.cadence, each.created) >= base.reviewed;
            if (keep || isNew) {
              expect(result.protection).not.toBeNull();
              expect(result.recommended.kind).not.toBe('weed');
            }
            if (result.recommended.kind === 'weed') {
              expect(result.protection).toBeNull();
              expect(result.reasons).toContainEqual(result.recommended.reason);
            }
            if (result.recommended.kind === 'stay') {
              expect(each.bucket).toBe('in-progress');
            }
          }
        },
      ),
    );
  });
});

describe('INV-7: older or staler tickets keep their reasons', () => {
  it('never removes a reason or a weed recommendation as a ticket ages', () => {
    fc.assert(
      fc.property(
        contextArb.chain((base) =>
          fc.record({
            base: fc.constant(base),
            subject: openTicketArb(base.today),
            older: fc.nat(800),
            staler: fc.nat(800),
          }),
        ),
        ({ base, subject, older, staler }) => {
          const created = (subject.created - older) as Day;
          const aged: OpenTicket = { ...subject, created, updated: Math.max(created, subject.updated - staler) as Day };
          const ruleContext = { cadence: base.cadence, today: base.today, formula: formulaFor(subject.issueType, {}) };
          const before = letters(ruleSignals(subject, ruleContext));
          const after = letters(ruleSignals(aged, ruleContext));
          expect(after).toEqual(expect.arrayContaining([...before]));

          const ctx = context(base);
          const was = assess(subject, ctx);
          const now = assess(aged, ctx);
          expect(letters(now.reasons)).toEqual(expect.arrayContaining([...letters(was.reasons)]));
          if (was.recommended.kind === 'weed') {
            expect(now.recommended.kind).toBe('weed');
          }
        },
      ),
    );
  });
});

describe('in-progress work follows its sprint', () => {
  it('recommends stay exactly when an unflagged ticket\'s sprint ends before the window closes', () => {
    fc.assert(
      fc.property(
        contextArb.chain((base) => fc.record({ base: fc.constant(base), subject: openTicketArb(base.today), window: fc.integer({ min: 1, max: 30 }) })),
        ({ base, subject, window }) => {
          const windowCloses = (base.today + window) as Day;
          const result = assess(subject, context({ ...base, windowCloses }));
          if (subject.bucket === 'in-progress' && result.recommended.kind !== 'weed') {
            const finishes = subject.sprintEnd !== null && subject.sprintEnd < windowCloses;
            expect(result.recommended.kind).toBe(finishes ? 'stay' : 'roll-over');
          }
        },
      ),
    );
  });
});

describe('still wanted', () => {
  it('never flags a ticket with votes or watchers as untouched', () => {
    fc.assert(
      fc.property(
        contextArb.chain((base) => fc.record({ base: fc.constant(base), subject: openTicketArb(base.today) })),
        ({ base, subject }) => {
          const ruleContext = { cadence: base.cadence, today: base.today, formula: formulaFor(subject.issueType, {}) };
          const irrelevant = ruleSignals(subject, ruleContext).find((signal) => signal.letter === 'I');
          if (subject.votes >= 1 || subject.watchers >= 3) {
            expect(irrelevant?.evidence ?? '').not.toContain('untouched');
          }
        },
      ),
    );
  });
});
