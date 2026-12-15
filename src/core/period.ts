import { assertNever, type Cadence, type Day, type EndRule, type PeriodIndex, type Series } from './types';

const msPerDay = 86_400_000;

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export type CivilDate = { readonly year: number; readonly month: number; readonly date: number };

export type Step = { readonly unit: 'day' | 'month'; readonly count: number };

export type PeriodRange = { readonly start: Day; readonly end: Day };

export const dayOf = (year: number, month: number, date: number): Day => {
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, date);
  return Math.floor(value.getTime() / msPerDay) as Day;
};

export const civilOf = (day: Day): CivilDate => {
  const value = new Date(day * msPerDay);
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, date: value.getUTCDate() };
};

const daysInMonth = (year: number, month: number): number => dayOf(year, month + 1, 1) - dayOf(year, month, 1);

const monthIndexOf = (day: Day): number => {
  const { year, month } = civilOf(day);
  return year * 12 + month - 1;
};

const addMonths = (day: Day, months: number): Day => {
  const { year, month, date } = civilOf(day);
  const total = year * 12 + month - 1 + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total - targetYear * 12 + 1;
  return dayOf(targetYear, targetMonth, Math.min(date, daysInMonth(targetYear, targetMonth)));
};

export const addSteps = (day: Day, step: Step, steps: number): Day => {
  switch (step.unit) {
    case 'day':
      return (day + step.count * steps) as Day;
    case 'month':
      return addMonths(day, step.count * steps);
    default:
      return assertNever(step.unit);
  }
};

export const stepOf = (cadence: Cadence): Step => {
  switch (cadence.kind) {
    case 'monthly':
      return { unit: 'month', count: 1 };
    case 'quarterly':
      return { unit: 'month', count: 3 };
    case 'half-yearly':
      return { unit: 'month', count: 6 };
    case 'yearly':
      return { unit: 'month', count: 12 };
    case 'custom':
      switch (cadence.unit) {
        case 'day':
          return { unit: 'day', count: cadence.every };
        case 'week':
          return { unit: 'day', count: cadence.every * 7 };
        case 'month':
          return { unit: 'month', count: cadence.every };
        case 'quarter':
          return { unit: 'month', count: cadence.every * 3 };
        case 'year':
          return { unit: 'month', count: cadence.every * 12 };
        default:
          return assertNever(cadence.unit);
      }
    default:
      return assertNever(cadence);
  }
};

const originOf = (cadence: Cadence): Day => (cadence.kind === 'custom' ? cadence.start : dayOf(1970, 1, 1));

export const periodStart = (cadence: Cadence, index: PeriodIndex): Day =>
  addSteps(originOf(cadence), stepOf(cadence), index);

export const periodRange = (cadence: Cadence, index: PeriodIndex): PeriodRange => ({
  start: periodStart(cadence, index),
  end: periodStart(cadence, (index + 1) as PeriodIndex),
});

export const periodIndexOf = (cadence: Cadence, day: Day): PeriodIndex => {
  const origin = originOf(cadence);
  const step = stepOf(cadence);
  const estimate =
    step.unit === 'day'
      ? Math.floor((day - origin) / step.count)
      : Math.floor((monthIndexOf(day) - monthIndexOf(origin)) / step.count);
  let index = estimate;
  while (addSteps(origin, step, index) > day) {
    index -= 1;
  }
  while (addSteps(origin, step, index + 1) <= day) {
    index += 1;
  }
  return index as PeriodIndex;
};

export const elapsedPeriods = (cadence: Cadence, from: Day, to: Day): number => {
  if (to < from) {
    return 0;
  }
  const step = stepOf(cadence);
  let count =
    step.unit === 'day'
      ? Math.floor((to - from) / step.count)
      : Math.floor((monthIndexOf(to) - monthIndexOf(from)) / step.count);
  while (count > 0 && addSteps(from, step, count) > to) {
    count -= 1;
  }
  return count;
};

const monthName = (month: number): string => monthNames[month - 1] ?? String(month);

export const formatDay = (day: Day): string => {
  const { year, month, date } = civilOf(day);
  return `${monthName(month)} ${String(date)}, ${String(year)}`;
};

const rangeLabel = (range: PeriodRange): string => {
  const last = (range.end - 1) as Day;
  if (last === range.start) {
    return formatDay(range.start);
  }
  const from = civilOf(range.start);
  const to = civilOf(last);
  const toLabel = formatDay(last);
  return from.year === to.year
    ? `${monthName(from.month)} ${String(from.date)} – ${toLabel}`
    : `${formatDay(range.start)} – ${toLabel}`;
};

export const periodLabel = (cadence: Cadence, index: PeriodIndex): string => {
  const { year, month } = civilOf(periodStart(cadence, index));
  switch (cadence.kind) {
    case 'monthly':
      return `${monthName(month)} ${String(year)}`;
    case 'quarterly':
      return `Q${String(Math.floor((month - 1) / 3) + 1)} ${String(year)}`;
    case 'half-yearly':
      return `H${month <= 6 ? '1' : '2'} ${String(year)}`;
    case 'yearly':
      return String(year);
    case 'custom':
      return rangeLabel(periodRange(cadence, index));
    default:
      return assertNever(cadence);
  }
};

declare const patternBrand: unique symbol;
export type NamingPattern = string & { readonly [patternBrand]: 'NamingPattern' };

export const defaultNamingPattern = '{base name} — {period}' as NamingPattern;

export const toNamingPattern = (value: string): NamingPattern | null =>
  value.includes('{period}') ? (value as NamingPattern) : null;

export const epicName = (pattern: NamingPattern, baseName: string, label: string): string =>
  pattern.replaceAll('{base name}', baseName).replaceAll('{period}', label);

const withinEndRule = (cadence: Cadence, ends: EndRule, first: PeriodIndex, index: PeriodIndex): boolean => {
  switch (ends.kind) {
    case 'never':
      return true;
    case 'after':
      return index < first + ends.periods;
    case 'on':
      return periodStart(cadence, index) <= ends.date;
    default:
      return assertNever(ends);
  }
};

export const isInSeries = (series: Series, index: PeriodIndex): boolean =>
  index >= series.first && withinEndRule(series.cadence, series.ends, series.first, index);

export const nextPeriod = (series: Series, current: PeriodIndex): PeriodIndex | null => {
  const next = (current + 1) as PeriodIndex;
  return isInSeries(series, current) && isInSeries(series, next) ? next : null;
};

export const dayInZone = (instant: number, timeZone: string): Day | null => {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(instant);
  } catch {
    return null;
  }
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((candidate) => candidate.type === type)?.value);
  const year = part('year');
  const month = part('month');
  const date = part('day');
  return Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(date)
    ? dayOf(year, month, date)
    : null;
};

export const isoOfDay = (day: Day): string => {
  const { year, month, date } = civilOf(day);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
};

export const dayOfIso = (value: string): Day | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) {
    return null;
  }
  const day = dayOf(Number(match[1]), Number(match[2]), Number(match[3]));
  return isoOfDay(day) === value ? day : null;
};
