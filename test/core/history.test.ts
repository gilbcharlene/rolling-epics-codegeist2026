import { describe, expect, it } from 'vitest';
import { endsText, hasEnded, restorePlan, reviewStatus, reviewText, type StoredReport } from '../../src/core/history';
import { dayOf } from '../../src/core/period';
import type { Cart } from '../../src/core/cart';
import type { PeriodIndex, PositiveInt } from '../../src/core/types';
import { epicKey, key, openPeriod, q4, seriesRecord } from '../core/fixtures';

const q1 = (q4 + 1) as PeriodIndex;
const cart: Cart = { period: q4, epic: epicKey, builtOn: dayOf(2027, 1, 1), items: [] };
const closedQ4 = openPeriod({ cart, milestones: ['notified', 'closed'] });
const currentQ1 = openPeriod({ period: q1, epic: key('TD-300') });

const stored: StoredReport = {
  report: {
    period: q4,
    label: 'Q4 2026',
    epic: epicKey,
    nextEpicName: 'Tech Debt — Q1 2027',
    finished: [],
    rolledOver: [],
    leftOpen: [],
    weeded: [{ key: key('TD-2'), summary: 'Speed up search', reason: { letter: 'I', source: 'rule', evidence: 'Untouched.' } }],
    byReason: [{ letter: 'I', count: 1 }],
    approvers: ['approver-1'],
    closedOn: dayOf(2027, 1, 16),
  },
  restored: [],
};

describe('review status', () => {
  it('counts down while a cart is open, then shows when the next opens', () => {
    const inReview = seriesRecord({ kind: 'never' }, [openPeriod({ cart }), currentQ1]);
    expect(reviewText(reviewStatus(inReview, dayOf(2027, 1, 5)))).toBe('10 days left');
    expect(reviewText(reviewStatus(inReview, dayOf(2027, 1, 14)))).toBe('1 day left');
    expect(reviewText(reviewStatus(seriesRecord({ kind: 'never' }, [closedQ4, currentQ1]), dayOf(2027, 1, 20)))).toBe('Opens Apr 1, 2027');
  });

  it('ends once stopped', () => {
    const base = seriesRecord({ kind: 'never' }, [currentQ1]);
    const stopped = { ...base, config: { ...base.config, stopped: true } };
    expect(hasEnded(stopped)).toBe(true);
    expect(reviewText(reviewStatus(stopped, dayOf(2027, 1, 20)))).toBe('Ended');
  });

  it('ends once the last period closes', () => {
    const ended = seriesRecord({ kind: 'after', periods: 1 as PositiveInt }, [closedQ4]);
    expect(hasEnded(ended)).toBe(true);
    expect(reviewText(reviewStatus(ended, dayOf(2027, 1, 20)))).toBe('Ended');
    expect(hasEnded(seriesRecord({ kind: 'never' }, [closedQ4, currentQ1]))).toBe(false);
  });

  it('describes the end rule', () => {
    expect(endsText({ kind: 'never' })).toBe('Never');
    expect(endsText({ kind: 'after', periods: 4 as PositiveInt })).toBe('After 4 periods');
    expect(endsText({ kind: 'on', date: dayOf(2027, 6, 30) })).toBe('On Jun 30, 2027');
  });
});

describe('restorePlan', () => {
  it('returns a weeded ticket to the current open epic even when future epics exist ahead', () => {
    const q2 = (q1 + 1) as PeriodIndex;
    const aheadQ2 = openPeriod({ period: q2, epic: key('TD-301') });
    const plan = restorePlan(seriesRecord({ kind: 'never' }, [closedQ4, currentQ1, aheadQ2]), stored, key('TD-2'), 'approver-1');
    expect(plan).toMatchObject({ kind: 'restore', key: 'TD-2', target: 'TD-300', targetName: 'Tech Debt — Q1 2027', label: 'weeded-irrelevant' });
  });

  it('returns a weeded ticket to the newest open epic and removes its label', () => {
    const plan = restorePlan(seriesRecord({ kind: 'never' }, [closedQ4, currentQ1]), stored, key('TD-2'), 'approver-1');
    expect(plan).toMatchObject({ kind: 'restore', key: 'TD-2', target: 'TD-300', targetName: 'Tech Debt — Q1 2027', label: 'weeded-irrelevant' });
  });

  it('refuses tickets that were not weeded, already restored, or have nowhere to go', () => {
    const record = seriesRecord({ kind: 'never' }, [closedQ4, currentQ1]);
    expect(restorePlan(record, stored, key('TD-1'), 'a')).toEqual({ kind: 'not-weeded' });
    expect(restorePlan(record, { ...stored, restored: [key('TD-2')] }, key('TD-2'), 'a')).toEqual({ kind: 'already-restored' });
    expect(restorePlan(seriesRecord({ kind: 'after', periods: 1 as PositiveInt }, [closedQ4]), stored, key('TD-2'), 'a')).toEqual({ kind: 'no-open-epic' });
  });
});
