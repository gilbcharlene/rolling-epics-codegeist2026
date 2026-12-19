import { doc, mention, paragraph, text, type AdfDoc } from './adf';
import { weededLabel } from './apply';
import { reviewWindow } from './cartview';
import { epicName, formatDay, nextPeriod, periodLabel, periodRange } from './period';
import { hasMilestone, type PeriodRecord, type SeriesRecord } from './record';
import type { Report, WeededLine } from './report';
import { assertNever, type Day, type EndRule, type IssueKey } from './types';

export type PeriodState = 'closed' | 'review' | 'current';

export type ReviewStatus =
  | { readonly kind: 'open'; readonly daysLeft: number; readonly closesOn: string }
  | { readonly kind: 'opens'; readonly on: string }
  | { readonly kind: 'ended' };

export type StoredReport = { readonly report: Report; readonly restored: readonly IssueKey[] };

export const periodState = (period: PeriodRecord): PeriodState => {
  if (hasMilestone(period, 'closed')) {
    return 'closed';
  }
  return period.cart === null ? 'current' : 'review';
};

export const periodName = (record: SeriesRecord, period: PeriodRecord): string =>
  epicName(record.config.pattern, record.config.baseName, periodLabel(record.config.series.cadence, period.period));

export const latestPeriod = (record: SeriesRecord): PeriodRecord | undefined =>
  record.periods.toSorted((left, right) => right.period - left.period).at(0);

export const currentPeriod = (record: SeriesRecord): PeriodRecord | undefined =>
  record.periods.filter((period) => periodState(period) === 'current').toSorted((left, right) => left.period - right.period).at(0) ??
  latestPeriod(record);

export const hasEnded = (record: SeriesRecord): boolean => {
  if (record.config.stopped) {
    return true;
  }
  const latest = latestPeriod(record);
  return latest === undefined || (hasMilestone(latest, 'closed') && nextPeriod(record.config.series, latest.period) === null);
};

export const reviewStatus = (record: SeriesRecord, today: Day): ReviewStatus => {
  if (record.config.stopped) {
    return { kind: 'ended' };
  }
  const { cadence } = record.config.series;
  const inReview = record.periods.find((period) => periodState(period) === 'review');
  if (inReview !== undefined) {
    const window = reviewWindow(cadence, inReview, record.config.reviewDays, today);
    return { kind: 'open', daysLeft: window.daysLeft, closesOn: window.closesOn };
  }
  const current = currentPeriod(record);
  if (current === undefined || hasEnded(record) || periodState(current) === 'closed') {
    return { kind: 'ended' };
  }
  return { kind: 'opens', on: formatDay(periodRange(cadence, current.period).end) };
};

export const reviewText = (status: ReviewStatus): string => {
  switch (status.kind) {
    case 'open':
      return status.daysLeft === 1 ? '1 day left' : `${String(status.daysLeft)} days left`;
    case 'opens':
      return `Opens ${status.on}`;
    case 'ended':
      return 'Ended';
    default:
      return assertNever(status);
  }
};

export const endsText = (ends: EndRule): string => {
  switch (ends.kind) {
    case 'never':
      return 'Never';
    case 'after':
      return ends.periods === 1 ? 'After 1 period' : `After ${String(ends.periods)} periods`;
    case 'on':
      return `On ${formatDay(ends.date)}`;
    default:
      return assertNever(ends);
  }
};

export type RestorePlan =
  | {
      readonly kind: 'restore';
      readonly key: IssueKey;
      readonly target: IssueKey;
      readonly targetName: string;
      readonly label: string;
      readonly comment: AdfDoc;
    }
  | { readonly kind: 'not-weeded' }
  | { readonly kind: 'already-restored' }
  | { readonly kind: 'no-open-epic' };

const openEpic = (record: SeriesRecord): PeriodRecord | undefined => {
  const open = record.periods.filter((period) => !hasMilestone(period, 'closed')).toSorted((left, right) => left.period - right.period);
  return open.find((period) => periodState(period) === 'current') ?? open.at(0);
};

export const restorePlan = (record: SeriesRecord, stored: StoredReport, key: IssueKey, approver: string): RestorePlan => {
  const weeded: WeededLine | undefined = stored.report.weeded.find((line) => line.key === key);
  if (weeded === undefined) {
    return { kind: 'not-weeded' };
  }
  if (stored.restored.includes(key)) {
    return { kind: 'already-restored' };
  }
  const target = openEpic(record);
  if (target === undefined) {
    return { kind: 'no-open-epic' };
  }
  const targetName = periodName(record, target);
  return {
    kind: 'restore',
    key,
    target: target.epic,
    targetName,
    label: weededLabel(weeded.reason),
    comment: doc(paragraph(text(`Restored from the ${stored.report.label} Weeding Report to ${targetName}. Restored by `), mention(approver), text('.'))),
  };
};
