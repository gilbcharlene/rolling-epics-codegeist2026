import { describe, expect, it } from 'vitest';
import { currentPeriod, reviewStatus } from '../../src/core/history';
import { dayOf } from '../../src/core/period';
import type { PlanAhead, SeriesRecord } from '../../src/core/record';
import { planRollover } from '../../src/core/rollover';
import { defaultSetupForm, readSetup } from '../../src/core/setup';
import { simulate } from '../../src/core/simulate';
import type { EndRule, PeriodIndex } from '../../src/core/types';
import { child, epicKey, key, q4, seriesRecord, snapshot } from './fixtures';

const q1 = (q4 + 1) as PeriodIndex;
const q2 = (q4 + 2) as PeriodIndex;
const midQ4 = dayOf(2026, 11, 15);

const planning = (ahead: PlanAhead, ends: EndRule = { kind: 'never' }): SeriesRecord => {
  const record = seriesRecord(ends);
  return { ...record, config: { ...record.config, ahead } };
};

const kinds = (ops: ReturnType<typeof planRollover>): readonly string[] =>
  ops.map((op) => (op.kind === 'create-epic' ? `create ${op.summary}` : op.kind === 'link-epics' ? `link ${String(op.earlier)}` : op.kind));

describe('creating epics ahead', () => {
  it('creates nothing mid-period when the series does not plan ahead', () => {
    expect(planRollover(snapshot(midQ4, [], planning(0)))).toEqual([]);
  });

  it('creates and links the next epics mid-period, without a cart', () => {
    expect(kinds(planRollover(snapshot(midQ4, [], planning(2))))).toEqual([
      'create Tech Debt — Q1 2027',
      `link ${String(q4)}`,
      'create Tech Debt — Q2 2027',
      `link ${String(q1)}`,
    ]);
  });

  it('stops at the end of the series', () => {
    expect(kinds(planRollover(snapshot(midQ4, [], planning(3, { kind: 'after', periods: 2 } as EndRule))))).toEqual([
      'create Tech Debt — Q1 2027',
      `link ${String(q4)}`,
    ]);
  });

  it('rolls over into the epic made ahead and keeps the window ahead', () => {
    const start = snapshot(midQ4, [], planning(1));
    const planned = simulate(start, planRollover(start));
    const open = child({ key: key('TD-1'), parent: epicKey, bucket: 'not-started', created: dayOf(2026, 10, 2), updated: dayOf(2026, 10, 2) });
    const closing = { ...planned, today: dayOf(2027, 1, 15), children: [open] };
    const afterCart = simulate(closing, planRollover({ ...closing, today: dayOf(2027, 1, 1) }));
    const ops = planRollover({ ...afterCart, today: dayOf(2027, 1, 15) });
    expect(ops.filter((op) => op.kind === 'create-epic')).toEqual([]);
    expect(ops).toContainEqual({ kind: 'move', issue: key('TD-1'), from: q4, to: q1 });
    const settled = simulate({ ...afterCart, today: dayOf(2027, 1, 15) }, ops);
    expect(settled.record.periods.map((period) => period.period)).toEqual([q4, q1, q2]);
  });

  it('treats the oldest epic without a cart as current', () => {
    const start = snapshot(midQ4, [], planning(2));
    const { record } = simulate(start, planRollover(start));
    expect(currentPeriod(record)?.period).toBe(q4);
    expect(reviewStatus(record, midQ4)).toEqual({ kind: 'opens', on: 'Jan 1, 2027' });
  });
});

describe('the Make rolling preview', () => {
  const today = dayOf(2026, 12, 15);

  it('lists no epics ahead by default', () => {
    expect(readSetup(defaultSetupForm(today), 'Tech Debt', today)).toMatchObject({ ahead: 0, preview: { ahead: [] } });
  });

  it('lists the epics it creates ahead, within the end of the series', () => {
    expect(readSetup({ ...defaultSetupForm(today), ahead: '2' }, 'Tech Debt', today)).toMatchObject({
      ahead: 2,
      preview: { ahead: ['Tech Debt — Q1 2027', 'Tech Debt — Q2 2027'] },
    });
    expect(readSetup({ ...defaultSetupForm(today), ahead: '4', ends: 'after', afterPeriods: '2' }, 'Tech Debt', today)).toMatchObject({
      preview: { ahead: ['Tech Debt — Q1 2027'] },
    });
  });
});
