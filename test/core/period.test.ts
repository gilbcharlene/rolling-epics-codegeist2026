import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  dayInZone,
  dayOf,
  dayOfIso,
  defaultNamingPattern,
  elapsedPeriods,
  epicName,
  isInSeries,
  isoOfDay,
  nextPeriod,
  periodIndexOf,
  periodLabel,
  periodRange,
  periodStart,
  toNamingPattern,
} from '../../src/core/period';
import type { Cadence, Day, PeriodIndex, PositiveInt, Series } from '../../src/core/types';
import { cadenceArb, dayArb, periodIndexArb, seriesArb } from './arbitraries';

const labelOn = (cadence: Cadence, year: number, month: number, date: number): string =>
  periodLabel(cadence, periodIndexOf(cadence, dayOf(year, month, date)));

const custom = (every: number, unit: 'day' | 'week' | 'month', start: Day): Cadence => ({
  kind: 'custom',
  every: every as PositiveInt,
  unit,
  start,
});

describe('period labels', () => {
  it('names calendar periods', () => {
    expect(labelOn({ kind: 'monthly' }, 2027, 1, 15)).toBe('Jan 2027');
    expect(labelOn({ kind: 'quarterly' }, 2026, 11, 3)).toBe('Q4 2026');
    expect(labelOn({ kind: 'quarterly' }, 2027, 1, 1)).toBe('Q1 2027');
    expect(labelOn({ kind: 'half-yearly' }, 2027, 6, 30)).toBe('H1 2027');
    expect(labelOn({ kind: 'half-yearly' }, 2027, 7, 1)).toBe('H2 2027');
    expect(labelOn({ kind: 'yearly' }, 2027, 12, 31)).toBe('2027');
  });

  it('names custom periods by their dates', () => {
    const sixWeeks = custom(6, 'week', dayOf(2027, 1, 5));
    expect(periodLabel(sixWeeks, 0 as PeriodIndex)).toBe('Jan 5 – Feb 15, 2027');
    const twoMonths = custom(2, 'month', dayOf(2026, 11, 2));
    expect(periodLabel(twoMonths, 0 as PeriodIndex)).toBe('Nov 2, 2026 – Jan 1, 2027');
    expect(periodLabel(custom(1, 'day', dayOf(2027, 3, 9)), 0 as PeriodIndex)).toBe('Mar 9, 2027');
  });

  it('clamps month ends without drifting', () => {
    const monthly = custom(1, 'month', dayOf(2027, 1, 31));
    expect(isoOfDay(periodStart(monthly, 1 as PeriodIndex))).toBe('2027-02-28');
    expect(isoOfDay(periodStart(monthly, 2 as PeriodIndex))).toBe('2027-03-31');
  });
});

describe('INV-1: periods tile time', () => {
  it('puts every day in exactly the period whose range contains it', () => {
    fc.assert(
      fc.property(cadenceArb, dayArb, (cadence, day) => {
        const index = periodIndexOf(cadence, day);
        const range = periodRange(cadence, index);
        expect(range.start).toBeLessThanOrEqual(day);
        expect(day).toBeLessThan(range.end);
      }),
    );
  });

  it('makes each period end where the next begins', () => {
    fc.assert(
      fc.property(cadenceArb, periodIndexArb(-50, 3000), (cadence, index) => {
        const range = periodRange(cadence, index);
        const next = periodRange(cadence, (index + 1) as PeriodIndex);
        expect(range.start).toBeLessThan(range.end);
        expect(next.start).toBe(range.end);
        expect(periodIndexOf(cadence, range.start)).toBe(index);
        expect(periodIndexOf(cadence, (range.end - 1) as Day)).toBe(index);
      }),
    );
  });
});

describe('elapsed periods', () => {
  it('counts whole periods between two days', () => {
    const quarterly: Cadence = { kind: 'quarterly' };
    expect(elapsedPeriods(quarterly, dayOf(2026, 1, 15), dayOf(2026, 4, 14))).toBe(0);
    expect(elapsedPeriods(quarterly, dayOf(2026, 1, 15), dayOf(2026, 4, 15))).toBe(1);
    expect(elapsedPeriods(quarterly, dayOf(2026, 4, 15), dayOf(2026, 1, 15))).toBe(0);
  });

  it('grows as the start moves earlier or the end moves later', () => {
    fc.assert(
      fc.property(cadenceArb, dayArb, fc.nat(800), fc.nat(800), fc.nat(800), (cadence, from, gap, earlier, later) => {
        const to = (from + gap) as Day;
        const base = elapsedPeriods(cadence, from, to);
        expect(elapsedPeriods(cadence, (from - earlier) as Day, to)).toBeGreaterThanOrEqual(base);
        expect(elapsedPeriods(cadence, from, (to + later) as Day)).toBeGreaterThanOrEqual(base);
      }),
    );
  });
});

describe('INV-8: end rules', () => {
  const walk = (series: Series, limit: number): readonly PeriodIndex[] => {
    const produced: PeriodIndex[] = [series.first];
    let current: PeriodIndex | null = series.first;
    while (produced.length <= limit && current !== null) {
      current = nextPeriod(series, current);
      if (current !== null) {
        produced.push(current);
      }
    }
    return produced;
  };

  it('never produces a period past the end rule', () => {
    fc.assert(
      fc.property(seriesArb, (series) => {
        const produced = walk(series, 60);
        const [, ...successors] = produced;
        for (const index of successors) {
          expect(isInSeries(series, index)).toBe(true);
        }
        switch (series.ends.kind) {
          case 'never':
            expect(produced).toHaveLength(61);
            break;
          case 'after':
            expect(produced).toHaveLength(Math.min(series.ends.periods, 61));
            break;
          case 'on': {
            const date = series.ends.date;
            for (const index of successors) {
              expect(periodStart(series.cadence, index)).toBeLessThanOrEqual(date);
            }
            const last = produced[produced.length - 1];
            if (last !== undefined && produced.length <= 60) {
              expect(periodStart(series.cadence, (last + 1) as PeriodIndex)).toBeGreaterThan(date);
            }
            break;
          }
        }
      }),
    );
  });

  it('stops after the chosen number of periods', () => {
    const series: Series = { cadence: { kind: 'quarterly' }, first: 228 as PeriodIndex, ends: { kind: 'after', periods: 2 as PositiveInt } };
    expect(nextPeriod(series, 228 as PeriodIndex)).toBe(229);
    expect(nextPeriod(series, 229 as PeriodIndex)).toBeNull();
  });
});

describe('epic names', () => {
  it('fills the naming pattern', () => {
    expect(epicName(defaultNamingPattern, 'Tech Debt', 'Q1 2027')).toBe('Tech Debt — Q1 2027');
    const pattern = toNamingPattern('{period}: {base name}');
    expect(pattern).not.toBeNull();
    if (pattern !== null) {
      expect(epicName(pattern, 'Tech Debt', 'Q1 2027')).toBe('Q1 2027: Tech Debt');
    }
  });

  it('rejects a pattern without a period', () => {
    expect(toNamingPattern('{base name}')).toBeNull();
  });
});

describe('site time zone', () => {
  const instant = Date.UTC(2026, 11, 31, 23, 30);

  it('reads the calendar day in the site time zone', () => {
    expect(dayInZone(instant, 'Pacific/Auckland')).toBe(dayOf(2027, 1, 1));
    expect(dayInZone(instant, 'America/Los_Angeles')).toBe(dayOf(2026, 12, 31));
    expect(dayInZone(instant, 'UTC')).toBe(dayOf(2026, 12, 31));
  });

  it('rejects an unknown time zone', () => {
    expect(dayInZone(instant, 'Mars/Olympus_Mons')).toBeNull();
  });
});

describe('ISO days', () => {
  it('round-trips', () => {
    fc.assert(fc.property(dayArb, (day) => { expect(dayOfIso(isoOfDay(day))).toBe(day); }));
  });

  it('rejects impossible dates', () => {
    expect(dayOfIso('2026-02-30')).toBeNull();
    expect(dayOfIso('2026-2-3')).toBeNull();
  });
});
