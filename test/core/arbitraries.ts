import fc from 'fast-check';
import type { Formula, Limit } from '../../src/core/eligibility';
import { dayOf } from '../../src/core/period';
import {
  mustieLetters,
  type Cadence,
  type CustomUnit,
  type Day,
  type EndRule,
  type IssueKey,
  type OpenTicket,
  type PeriodIndex,
  type PositiveInt,
  type Series,
} from '../../src/core/types';

export const minDay = dayOf(1990, 1, 1);
export const maxDay = dayOf(2150, 12, 31);

export const dayArb: fc.Arbitrary<Day> = fc.integer({ min: minDay, max: maxDay }).map((value) => value as Day);

export const positiveIntArb = (max: number): fc.Arbitrary<PositiveInt> =>
  fc.integer({ min: 1, max }).map((value) => value as PositiveInt);

const unitArb: fc.Arbitrary<CustomUnit> = fc.constantFrom('day', 'week', 'month', 'quarter', 'year');

export const cadenceArb: fc.Arbitrary<Cadence> = fc.oneof(
  fc.constant<Cadence>({ kind: 'monthly' }),
  fc.constant<Cadence>({ kind: 'quarterly' }),
  fc.constant<Cadence>({ kind: 'half-yearly' }),
  fc.constant<Cadence>({ kind: 'yearly' }),
  fc.record({ every: positiveIntArb(12), unit: unitArb, start: dayArb }).map(
    ({ every, unit, start }): Cadence => ({ kind: 'custom', every, unit, start }),
  ),
);

export const periodIndexArb = (min: number, max: number): fc.Arbitrary<PeriodIndex> =>
  fc.integer({ min, max }).map((value) => value as PeriodIndex);

export const endRuleArb: fc.Arbitrary<EndRule> = fc.oneof(
  fc.constant<EndRule>({ kind: 'never' }),
  positiveIntArb(40).map((periods): EndRule => ({ kind: 'after', periods })),
  dayArb.map((date): EndRule => ({ kind: 'on', date })),
);

export const limitArb: fc.Arbitrary<Limit> = fc.oneof(
  fc.constant<Limit>({ kind: 'skip' }),
  positiveIntArb(6).map((periods): Limit => ({ kind: 'periods', periods })),
);

export const formulaArb: fc.Arbitrary<Formula> = fc.record({
  maxAge: limitArb,
  maxUntouched: limitArb,
  checks: fc.subarray([...mustieLetters], { minLength: 1 }),
});

export const issueKeyArb: fc.Arbitrary<IssueKey> = fc
  .integer({ min: 1, max: 60 })
  .map((value) => `TD-${String(value)}` as IssueKey);

export const openTicketArb = (today: Day): fc.Arbitrary<OpenTicket> =>
  fc
    .record({
      key: issueKeyArb,
      issueType: fc.constantFrom('Bug', 'Story', 'Task', 'Spike', 'Chore'),
      bucket: fc.constantFrom('not-started' as const, 'in-progress' as const),
      summary: fc.string(),
      description: fc.constantFrom('', 'Steps to reproduce.', 'Acceptance criteria: works.'),
      estimate: fc.option(fc.integer({ min: 1, max: 13 }), { nil: null }),
      createdAgo: fc.integer({ min: 0, max: 2000 }),
      touchedAfter: fc.integer({ min: 0, max: 2000 }),
      lowestPriority: fc.boolean(),
      sprintEndIn: fc.option(fc.integer({ min: -10, max: 60 }), { nil: null }),
      votes: fc.nat(3),
      watchers: fc.nat(3),
      labels: fc.subarray(['keep', 'backend', 'Keep']),
      links: fc.array(issueKeyArb, { maxLength: 3 }),
      duplicateCount: fc.nat(3),
      reporterActive: fc.boolean(),
    })
    .map((raw): OpenTicket => {
      const created = (today - raw.createdAgo) as Day;
      const updated = Math.min(today, created + raw.touchedAfter) as Day;
      return {
        key: raw.key,
        issueType: raw.issueType,
        bucket: raw.bucket,
        summary: raw.summary,
        description: raw.description,
        estimate: raw.estimate,
        created,
        updated,
        lowestPriority: raw.lowestPriority,
        sprintEnd: raw.sprintEndIn === null ? null : ((today + raw.sprintEndIn) as Day),
        votes: raw.votes,
        watchers: raw.watchers,
        labels: raw.labels,
        links: raw.links,
        duplicates: raw.links.slice(0, raw.duplicateCount),
        reporter: { accountId: 'reporter', active: raw.reporterActive },
      };
    });

export const seriesArb: fc.Arbitrary<Series> = fc.record({
  cadence: cadenceArb,
  first: periodIndexArb(0, 400),
  ends: endRuleArb,
});
