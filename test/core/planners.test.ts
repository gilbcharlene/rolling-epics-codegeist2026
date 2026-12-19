import { describe, expect, it } from 'vitest';
import { plainText } from '../../src/core/adf';
import { planApply, type ApplyInput } from '../../src/core/apply';
import { dayOf } from '../../src/core/period';
import { periodRecord, type PlanOp } from '../../src/core/record';
import { buildReport } from '../../src/core/report';
import { planRollover, type RolloverSnapshot } from '../../src/core/rollover';
import { simulate, simulatedEpicKey } from '../../src/core/simulate';
import type { PeriodIndex, PositiveInt, Signal } from '../../src/core/types';
import { child, epicKey, key, q4, reporter, seriesRecord, snapshot } from './fixtures';

const q1 = (q4 + 1) as PeriodIndex;
const kinds = (ops: readonly PlanOp[]): readonly string[] => ops.map((op) => op.kind);

const children = [
  child({ key: key('TD-118'), issueType: 'Bug', description: '', estimate: null, created: dayOf(2026, 1, 10), updated: dayOf(2026, 3, 1) }),
  child({ key: key('TD-131'), updated: dayOf(2026, 5, 1), created: dayOf(2025, 9, 1) }),
  child({ key: key('TD-136'), bucket: 'in-progress', issueType: 'Task', sprintEnd: dayOf(2027, 1, 9) }),
  child({ key: key('TD-150'), issueType: 'Task', labels: ['keep'], updated: dayOf(2026, 3, 1), created: dayOf(2026, 1, 1) }),
  child({ key: key('TD-160'), bucket: 'done' }),
];

const advance = (state: RolloverSnapshot, today: ReturnType<typeof dayOf>): RolloverSnapshot => ({ ...state, today });

const rolled = (state: RolloverSnapshot): RolloverSnapshot => simulate(state, planRollover(state));

describe('rollover at period end', () => {
  it('does nothing before the period ends', () => {
    expect(planRollover(snapshot(dayOf(2026, 12, 31), children))).toEqual([]);
  });

  it('creates and links the next epic, stores the cart and notifies the reporter', () => {
    const ops = planRollover(snapshot(dayOf(2027, 1, 1), children));
    expect(kinds(ops)).toEqual(['create-epic', 'link-epics', 'store-cart', 'comment', 'mark']);
    expect(ops[0]).toEqual({ kind: 'create-epic', period: q1, from: epicKey, summary: 'Tech Debt — Q1 2027' });
    const cart = ops[2];
    expect(cart?.kind === 'store-cart' ? cart.cart.items.map((item) => [item.key, item.recommended.kind]) : []).toEqual([
      ['TD-118', 'weed'],
      ['TD-131', 'weed'],
      ['TD-136', 'stay'],
      ['TD-150', 'roll-over'],
    ]);
    const notify = ops[3];
    expect(notify?.kind === 'comment' ? plainText(notify.body) : '').toBe(
      `@${reporter} Weeding Cart for Q4 2026 is ready: 4 tickets, 2 recommended to weed. Review window closes Jan 15, 2027. Anything you don't decide rolls over to Tech Debt — Q1 2027.`,
    );
  });

  it('reminds halfway through the window while items are undecided', () => {
    const opened = rolled(snapshot(dayOf(2027, 1, 1), children));
    expect(planRollover(advance(opened, dayOf(2027, 1, 7)))).toEqual([]);
    const remind = planRollover(advance(opened, dayOf(2027, 1, 8)));
    expect(kinds(remind)).toEqual(['comment', 'mark']);
    expect(remind[0]?.kind === 'comment' ? plainText(remind[0].body) : '').toBe(
      `@${reporter} 4 of 4 tickets in the Q4 2026 Weeding Cart are undecided. Review window closes Jan 15, 2027.`,
    );
  });

  it('catches up when the job missed the window', () => {
    const ops = planRollover(snapshot(dayOf(2027, 2, 1), children));
    expect(kinds(ops)).toEqual([
      'create-epic',
      'link-epics',
      'store-cart',
      'comment',
      'mark',
      'store-report',
      'move',
      'move',
      'move',
      'move',
      'close-epic',
      'comment',
      'mark',
    ]);
  });
});

describe('applying decisions', () => {
  const opened = rolled(snapshot(dayOf(2027, 1, 1), children));
  const period = periodRecord(opened.record, q4);
  const superseded: Signal = { letter: 'S', source: 'agent', evidence: 'same goal', by: key('TD-142') };
  const input = (requests: ApplyInput['requests'], approver = 'approver-1'): ApplyInput => {
    if (period === undefined) {
      throw new Error('missing period');
    }
    return { cadence: opened.record.config.series.cadence, period, next: { period: q1, name: 'Tech Debt — Q1 2027' }, approver, today: dayOf(2027, 1, 3), requests };
  };

  it('weeds with a comment, label, duplicate link and close', () => {
    const result = planApply(input([{ key: key('TD-131'), decision: { kind: 'weed', reason: superseded } }]));
    expect(result.kind).toBe('planned');
    const ops = result.kind === 'planned' ? result.ops : [];
    expect(kinds(ops)).toEqual(['comment', 'add-label', 'link-issues', 'close-ticket', 'record-decision']);
    expect(ops[0]?.kind === 'comment' ? plainText(ops[0].body) : '').toBe(
      `Weeded at Q4 2026 rollover. Reason: Superseded by TD-142. Approved by @approver-1. Reporter: @${reporter}.`,
    );
    expect(ops[1]).toEqual({ kind: 'add-label', issue: key('TD-131'), label: 'weeded-superseded' });
    expect(ops[2]).toEqual({ kind: 'link-issues', link: 'duplicate', from: key('TD-131'), to: key('TD-142') });
  });

  it('weeds on the reviewer\'s reason without a link', () => {
    const result = planApply(input([{ key: key('TD-131'), decision: { kind: 'weed', reason: { letter: 'S', source: 'reviewer' } } }]));
    const ops = result.kind === 'planned' ? result.ops : [];
    expect(kinds(ops)).toEqual(['comment', 'add-label', 'close-ticket', 'record-decision']);
    expect(ops[0]?.kind === 'comment' ? plainText(ops[0].body) : '').toContain("Reason: Superseded (reviewer's call).");
    expect(ops[1]).toEqual({ kind: 'add-label', issue: key('TD-131'), label: 'weeded-superseded' });
  });

  it('skips the reporter mention when the reporter approves', () => {
    const result = planApply(input([{ key: key('TD-118'), decision: { kind: 'weed', reason: { letter: 'I', source: 'rule', evidence: 'untouched for 3 periods' } } }], reporter));
    const ops = result.kind === 'planned' ? result.ops : [];
    expect(ops[0]?.kind === 'comment' ? plainText(ops[0].body) : '').toBe(
      `Weeded at Q4 2026 rollover. Reason: Irrelevant: untouched for 3 periods. Approved by @${reporter}.`,
    );
  });

  it('rolls an ugly ticket over with what is missing', () => {
    const result = planApply(input([{ key: key('TD-118'), decision: { kind: 'roll-over' } }]));
    const ops = result.kind === 'planned' ? result.ops : [];
    expect(kinds(ops)).toEqual(['comment', 'move', 'record-decision']);
    expect(ops[0]?.kind === 'comment' ? plainText(ops[0].body) : '').toBe(
      'Rolled over at Q4 2026 rollover to Tech Debt — Q1 2027. Ugly: no description, acceptance criteria or estimate. Approved by @approver-1.',
    );
  });

  it('rejects decisions the cart does not allow', () => {
    const result = planApply(
      input([
        { key: key('TD-131'), decision: { kind: 'stay' } },
        { key: key('TD-999'), decision: { kind: 'roll-over' } },
        { key: key('TD-136'), decision: { kind: 'stay' } },
        { key: key('TD-136'), decision: { kind: 'roll-over' } },
        { key: key('TD-118'), decision: { kind: 'weed', reason: { ...superseded, by: key('TD-118') } } },
      ]),
    );
    expect(result).toEqual({
      kind: 'rejected',
      problems: [
        { key: key('TD-131'), problem: 'stay-not-in-progress' },
        { key: key('TD-999'), problem: 'not-in-cart' },
        { key: key('TD-136'), problem: 'requested-twice' },
        { key: key('TD-118'), problem: 'points-to-itself' },
      ],
    });
  });

  it('refuses to apply a decision twice', () => {
    const first = planApply(input([{ key: key('TD-136'), decision: { kind: 'stay' } }]));
    const after = simulate(opened, first.kind === 'planned' ? first.ops : []);
    const again = periodRecord(after.record, q4);
    expect(again).toBeDefined();
    if (again !== undefined) {
      expect(planApply({ ...input([{ key: key('TD-136'), decision: { kind: 'roll-over' } }]), period: again })).toEqual({
        kind: 'rejected',
        problems: [{ key: key('TD-136'), problem: 'already-applied' }],
      });
    }
  });
});

describe('window close and the Weeding Report', () => {
  it('moves open work, closes the epic and posts the report', () => {
    const opened = rolled(snapshot(dayOf(2027, 1, 1), children));
    const period = periodRecord(opened.record, q4);
    if (period === undefined) {
      throw new Error('missing period');
    }
    const decided = planApply({
      cadence: opened.record.config.series.cadence,
      period,
      next: { period: q1, name: 'Tech Debt — Q1 2027' },
      approver: reporter,
      today: dayOf(2027, 1, 3),
      requests: [
        { key: key('TD-118'), decision: { kind: 'weed', reason: { letter: 'I', source: 'rule', evidence: 'untouched for 3 periods' } } },
        { key: key('TD-131'), decision: { kind: 'roll-over' } },
      ],
    });
    const applied = simulate(opened, decided.kind === 'planned' ? decided.ops : []);
    const closing = advance(applied, dayOf(2027, 1, 15));
    const ops = planRollover(closing);
    expect(kinds(ops)).toEqual(['store-report', 'move', 'move', 'close-epic', 'comment', 'mark']);
    const report = ops[4];
    expect(report?.kind === 'comment' ? plainText(report.body) : '').toBe(
      [
        'Weeding Report: Q4 2026',
        'Finished 1 · Rolled over 3 · Weeded 1',
        'Weeded by reason: Irrelevant 1.',
        'Weeded',
        'TD-118 Cache search results (Irrelevant: untouched for 3 periods)',
        'Rolled over to Tech Debt — Q1 2027',
        'TD-131 Cache search results',
        'TD-136 Cache search results',
        'TD-150 Cache search results',
        'Finished',
        'TD-160 Cache search results',
        `Approved by @${reporter}.`,
      ].join('\n'),
    );
    const closed = simulate(closing, ops);
    expect(closed.children.filter((each) => each.parent === simulatedEpicKey(q1)).map((each) => each.key)).toEqual([
      key('TD-131'),
      key('TD-136'),
      key('TD-150'),
    ]);
    expect(planRollover(closed)).toEqual([]);
  });

  it('does nothing once the series is stopped', () => {
    const base = seriesRecord();
    const stopped = { ...base, config: { ...base.config, stopped: true, ahead: 2 as const } };
    expect(planRollover(snapshot(dayOf(2027, 2, 1), children, stopped))).toEqual([]);
  });

  it('leaves open work in place when the series has ended', () => {
    const record = seriesRecord({ kind: 'after', periods: 1 as PositiveInt });
    const ops = planRollover(snapshot(dayOf(2027, 1, 20), children, record));
    expect(kinds(ops)).toEqual(['store-cart', 'comment', 'mark', 'store-report', 'close-epic', 'comment', 'mark']);
    const period = periodRecord(simulate(snapshot(dayOf(2027, 1, 20), children, record), ops.slice(0, 1)).record, q4);
    if (period === undefined) {
      throw new Error('missing period');
    }
    const report = buildReport({ cadence: record.config.series.cadence, period, children, nextEpicName: null, today: dayOf(2027, 1, 20) });
    expect(report.leftOpen.map((line) => line.key)).toEqual([key('TD-118'), key('TD-131'), key('TD-136'), key('TD-150')]);
    expect(report.rolledOver).toEqual([]);
  });
});
