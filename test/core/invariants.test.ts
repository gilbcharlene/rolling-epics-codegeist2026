import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { planApply, type DecisionRequest } from '../../src/core/apply';
import type { CartItem } from '../../src/core/cart';
import { epicName, nextPeriod, periodIndexOf, periodLabel, periodRange } from '../../src/core/period';
import { periodRecord, type Child, type PlanOp, type SeriesRecord } from '../../src/core/record';
import { planRollover, type RolloverSnapshot } from '../../src/core/rollover';
import { simulate } from '../../src/core/simulate';
import type { Day, InProgressDecision, PositiveInt } from '../../src/core/types';
import { cadenceArb, endRuleArb, openTicketArb } from './arbitraries';
import { epicKey, openPeriod, seriesRecord, snapshot } from './fixtures';

const scenarioArb = fc
  .record({
    cadence: cadenceArb,
    start: fc.integer({ min: 11_000, max: 60_000 }).map((value) => value as Day),
    ends: endRuleArb,
    reviewDays: fc.integer({ min: 1, max: 30 }).map((value) => value as PositiveInt),
    lateOpen: fc.nat(60),
    lateClose: fc.nat(60),
    choices: fc.array(fc.nat(4), { maxLength: 12 }),
  })
  .chain((base) => {
    const first = periodIndexOf(base.cadence, base.start);
    const end = periodRange(base.cadence, first).end;
    return fc.record({
      base: fc.constant({ ...base, first, end }),
      tickets: fc.uniqueArray(
        fc.tuple(openTicketArb(end), fc.constantFrom('done' as const, 'not-started' as const, 'in-progress' as const)),
        { selector: ([ticket]) => ticket.key, maxLength: 12 },
      ),
    });
  });

type Scenario = {
  readonly opened: RolloverSnapshot;
  readonly decided: RolloverSnapshot;
  readonly closed: RolloverSnapshot;
  readonly initial: readonly Child[];
  readonly openOps: readonly PlanOp[];
  readonly applyOps: readonly PlanOp[];
  readonly closeOps: readonly PlanOp[];
};

const decisionFor = (item: CartItem, choice: number, hasNext: boolean): InProgressDecision | null => {
  switch (choice) {
    case 1:
      return hasNext ? { kind: 'roll-over' } : null;
    case 2:
      return item.bucket === 'in-progress' ? { kind: 'stay' } : null;
    case 3:
      return { kind: 'weed', reason: item.reasons[0] ?? { letter: 'T', source: 'rule', evidence: 'chosen by reviewer' } };
    default:
      return null;
  }
};

type Generated = typeof scenarioArb extends fc.Arbitrary<infer T> ? T : never;

const build = ({ base, tickets }: Generated): Scenario => {
  const template = seriesRecord(base.ends, [openPeriod({ period: base.first })]);
  const record: SeriesRecord = {
    ...template,
    config: { ...template.config, reviewDays: base.reviewDays, series: { cadence: base.cadence, first: base.first, ends: base.ends } },
  };
  const initial: readonly Child[] = tickets.map(([ticket, bucket]) => ({ ...ticket, bucket, parent: epicKey }));
  const start = snapshot((base.end + (base.lateOpen % base.reviewDays)) as Day, initial, record);
  const openOps = planRollover(start);
  const opened = simulate(start, openOps);
  const period = periodRecord(opened.record, base.first);
  const next = nextPeriod(record.config.series, base.first);
  const requests: DecisionRequest[] = [];
  (period?.cart?.items ?? []).forEach((item, index) => {
    const decision = decisionFor(item, base.choices[index] ?? 0, next !== null);
    if (decision !== null) {
      requests.push({ key: item.key, decision });
    }
  });
  const applied =
    period === undefined
      ? null
      : planApply({
          cadence: base.cadence,
          period,
          next: next === null ? null : { period: next, name: epicName(record.config.pattern, 'Tech Debt', periodLabel(base.cadence, next)) },
          approver: 'approver',
          today: opened.today,
          requests,
        });
  if (applied?.kind === 'rejected') {
    throw new Error(`Unexpected rejection: ${JSON.stringify(applied.problems)}`);
  }
  const applyOps = applied?.ops ?? [];
  const decided = simulate(opened, applyOps);
  const closing: RolloverSnapshot = { ...decided, today: (base.end + base.reviewDays + base.lateClose) as Day };
  const closeOps = planRollover(closing);
  return { opened, decided, closed: simulate(closing, closeOps), initial, openOps, applyOps, closeOps };
};

const scenario = scenarioArb.map(build);

describe('INV-2: no child is lost or duplicated', () => {
  it('leaves every child done in the old epic, in a later epic, or weeded', () => {
    fc.assert(
      fc.property(scenario, ({ closed, initial, decided }) => {
        const later = new Set(closed.record.periods.filter((each) => each.epic !== epicKey).map((each) => each.epic));
        const weeded = new Set(
          (periodRecord(decided.record, closed.record.config.series.first)?.decisions ?? [])
            .filter((each) => each.decision.kind === 'weed')
            .map((each) => each.key),
        );
        expect(closed.children).toHaveLength(initial.length);
        expect(new Set(closed.children.map((each) => each.key)).size).toBe(initial.length);
        for (const each of closed.children) {
          const doneHere = each.bucket === 'done' && each.parent === epicKey;
          const inLater = later.has(each.parent);
          const weededHere = weeded.has(each.key) && each.bucket === 'done';
          const seriesEnded = later.size === 0 && each.parent === epicKey;
          expect(doneHere || inLater || weededHere || seriesEnded).toBe(true);
        }
      }),
    );
  });
});

describe('INV-3: done children never move', () => {
  it('plans no move for a child that started done', () => {
    fc.assert(
      fc.property(scenario, ({ initial, openOps, applyOps, closeOps }) => {
        const done = new Set(initial.filter((each) => each.bucket === 'done').map((each) => each.key));
        for (const op of [...openOps, ...applyOps, ...closeOps]) {
          if (op.kind === 'move') {
            expect(done.has(op.issue)).toBe(false);
          }
        }
      }),
    );
  });
});

describe('INV-4: nothing closes without an approved weed decision', () => {
  it('closes only tickets with a weed decision in the same plan', () => {
    fc.assert(
      fc.property(scenario, ({ openOps, applyOps, closeOps }) => {
        expect([...openOps, ...closeOps].some((op) => op.kind === 'close-ticket')).toBe(false);
        const approved = new Set(
          applyOps.flatMap((op) => (op.kind === 'record-decision' && op.decision.decision.kind === 'weed' ? [op.decision.key] : [])),
        );
        for (const op of applyOps) {
          if (op.kind === 'close-ticket') {
            expect(approved.has(op.issue)).toBe(true);
          }
        }
      }),
    );
  });
});

describe('INV-5: the rollover planner is idempotent', () => {
  it('plans nothing more after its own plan has run', () => {
    fc.assert(
      fc.property(scenario, ({ opened, decided, closed }) => {
        for (const state of [opened, decided, closed]) {
          expect(planRollover(simulate(state, planRollover(state)))).toEqual([]);
        }
        expect(planRollover(opened)).toEqual([]);
        expect(planRollover(closed)).toEqual([]);
      }),
    );
  });
});
