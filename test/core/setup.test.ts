import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildCart } from '../../src/core/cart';
import { cartRow, choicesFor, draftLabel, filterCounts, optionsFor, requestFor, reviewWindow, shownRows } from '../../src/core/cartview';
import { dayOf, isoOfDay, periodIndexOf, periodRange, periodStart } from '../../src/core/period';
import { defaultSetupForm, readSetup, type SetupForm } from '../../src/core/setup';
import type { Day, PositiveInt } from '../../src/core/types';
import { dayArb } from './arbitraries';
import { child, epicKey, key, openPeriod, q4, quarterly } from './fixtures';

const today = dayOf(2026, 12, 15);
const form = (change: Partial<SetupForm> = {}): SetupForm => ({ ...defaultSetupForm(today), ...change });

describe('reading the Make rolling form', () => {
  it('previews the default quarterly series', () => {
    expect(readSetup(form(), 'Tech Debt', today)).toMatchObject({
      kind: 'valid',
      series: { cadence: { kind: 'quarterly' }, first: q4, ends: { kind: 'never' } },
      reviewDays: 14,
      preview: { current: 'Tech Debt — Q4 2026', next: 'Tech Debt — Q1 2027', nextOpens: 'Jan 1, 2027' },
    });
  });

  it('uses calendar arithmetic for custom periods', () => {
    const result = readSetup(form({ repeats: 'custom', every: '2', unit: 'month', start: '2026-11-02' }), 'Ops', today);
    expect(result).toMatchObject({
      kind: 'valid',
      preview: { current: 'Ops — Nov 2, 2026 – Jan 1, 2027', next: 'Ops — Jan 2 – Mar 1, 2027', nextOpens: 'Jan 2, 2027' },
    });
  });

  it('has no next epic when the series ends with this period', () => {
    expect(readSetup(form({ ends: 'after', afterPeriods: '1' }), 'Tech Debt', today)).toMatchObject({
      kind: 'valid',
      preview: { next: null, nextOpens: null },
    });
  });

  it('reports every invalid field', () => {
    const result = readSetup(
      form({ repeats: 'custom', every: '0', ends: 'on', endDate: isoOfDay(today), reviewDays: 'two', pattern: '{base name}' }),
      'Tech Debt',
      today,
    );
    expect(result).toEqual({ kind: 'invalid', problems: ['every', 'end-date', 'review-days', 'pattern'] });
    expect(readSetup(form({ repeats: 'custom', start: '2027-01-01' }), 'x', today)).toEqual({ kind: 'invalid', problems: ['start'] });
  });

  it('always places today in the first period', () => {
    fc.assert(
      fc.property(dayArb, fc.constantFrom('monthly', 'quarterly', 'half-yearly', 'yearly', 'custom'), (day, repeats) => {
        const result = readSetup({ ...defaultSetupForm(day), repeats, start: isoOfDay((day - 40) as Day) }, 'x', day);
        if (result.kind !== 'valid') {
          return false;
        }
        const range = periodRange(result.series.cadence, result.series.first);
        return range.start <= day && day < range.end;
      }),
    );
  });
});

describe('the cart view', () => {
  const stale = child({ key: key('TD-2'), created: dayOf(2025, 1, 6), updated: dayOf(2025, 2, 1), description: '', estimate: null });
  const active = child({ key: key('TD-3'), bucket: 'in-progress', sprintEnd: dayOf(2027, 1, 9) });
  const fresh = child({ key: key('TD-4'), created: dayOf(2026, 11, 20) });
  const cart = buildCart({
    cadence: quarterly,
    period: q4,
    epic: epicKey,
    today: dayOf(2027, 1, 1),
    windowCloses: dayOf(2027, 1, 15),
    overrides: {},
    children: [stale, active, fresh],
    related: [],
    history: new Map([[key('TD-2'), { count: 2, last: (q4 - 1) as never }]]),
    agentSignals: new Map(),
  });
  const period = openPeriod({ cart });
  const items = cart.items;
  const [staleItem, activeItem, freshItem] = items;

  it('offers Weed only with a MUSTIE reason and Stay only for work in progress', () => {
    expect(staleItem && choicesFor(staleItem)).toEqual(['roll-over', 'weed']);
    expect(activeItem && choicesFor(activeItem)).toEqual(['stay', 'roll-over']);
    expect(freshItem && choicesFor(freshItem)).toEqual(['roll-over']);
  });

  it('turns choices into requests the apply planner accepts', () => {
    expect(staleItem && requestFor(staleItem, 'weed')).toMatchObject({ key: 'TD-2', decision: { kind: 'weed', reason: { letter: 'U' } } });
    expect(freshItem && requestFor(freshItem, 'weed')).toBeNull();
    expect(freshItem && requestFor(freshItem, 'stay')).toBeNull();
    expect(activeItem && requestFor(activeItem, 'stay')).toEqual({ key: 'TD-3', decision: { kind: 'stay' } });
  });

  it('explains each row in sentences', () => {
    const rows = items.map((item) => cartRow(period, item));
    expect(rows.map((row) => [row.key, row.recommended, row.history])).toEqual([
      ['TD-2', 'weed', 'Rolled over 2 times'],
      ['TD-3', 'stay', ''],
      ['TD-4', 'roll-over', ''],
    ]);
    expect(rows[1]?.why).toBe('In a sprint ending Jan 9, 2027.');
    expect(rows[2]?.why).toBe('Created this period.');
    expect(rows.every((row) => row.why === '' || /[.!?]$/.test(row.why))).toBe(true);
    expect(filterCounts(rows)).toEqual({ all: 3, weed: 1, 'roll-over': 1, stay: 1 });
    expect(shownRows(rows, 'stay').map((row) => row.key)).toEqual(['TD-3']);
  });

  it('shows an applied decision instead of a choice', () => {
    const decided = openPeriod({ cart, decisions: [{ key: key('TD-2'), decision: { kind: 'roll-over' }, by: 'x', on: today }] });
    expect(staleItem && cartRow(decided, staleItem).applied).toBe('roll-over');
  });

  it('counts the days left in the review window', () => {
    const end = periodRange(quarterly, q4).end;
    expect(reviewWindow(quarterly, period, 14 as PositiveInt, end)).toEqual({ closes: end + 14, closesOn: 'Jan 15, 2027', daysLeft: 14 });
    expect(reviewWindow(quarterly, period, 14 as PositiveInt, (end + 30) as Day).daysLeft).toBe(0);
    expect(periodStart(quarterly, periodIndexOf(quarterly, end))).toBe(end);
  });
});

describe('weeding on the reviewer\'s reason', () => {
  const unflagged = buildCart({
    cadence: quarterly,
    period: q4,
    epic: epicKey,
    today: dayOf(2027, 1, 1),
    windowCloses: dayOf(2027, 1, 15),
    overrides: {},
    children: [child({ key: key('TD-9'), parent: epicKey, bucket: 'not-started', created: dayOf(2026, 12, 1), updated: dayOf(2026, 12, 1) })],
    related: [],
    history: new Map(),
    agentSignals: new Map(),
  }).items[0];

  it('offers a weed for every MUSTIE reason when nothing was flagged', () => {
    expect(unflagged?.reasons).toEqual([]);
    expect(unflagged && optionsFor(unflagged)).toEqual(['roll-over', 'weed:M', 'weed:U', 'weed:S', 'weed:T', 'weed:I', 'weed:E']);
    expect(unflagged && requestFor(unflagged, 'weed')).toBeNull();
    expect(unflagged && requestFor(unflagged, 'weed:T')).toEqual({ key: 'TD-9', decision: { kind: 'weed', reason: { letter: 'T', source: 'reviewer' } } });
    expect(draftLabel('weed:T')).toBe('Weed · Trivial');
  });
});
