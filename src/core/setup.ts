import {
  dayOfIso,
  defaultNamingPattern,
  epicName,
  formatDay,
  isoOfDay,
  nextPeriod,
  periodIndexOf,
  periodLabel,
  periodStart,
  toNamingPattern,
  type NamingPattern,
} from './period';
import {
  toPositiveInt,
  type Cadence,
  type CustomUnit,
  type Day,
  type EndRule,
  type NonEmpty,
  type PositiveInt,
  type Series,
} from './types';

export type Repeats = 'monthly' | 'quarterly' | 'half-yearly' | 'yearly' | 'custom';
export type EndsChoice = 'never' | 'after' | 'on';

export type SetupForm = {
  readonly repeats: Repeats;
  readonly every: string;
  readonly unit: CustomUnit;
  readonly start: string;
  readonly ends: EndsChoice;
  readonly afterPeriods: string;
  readonly endDate: string;
  readonly reviewDays: string;
  readonly pattern: string;
};

export type SetupProblem = 'every' | 'start' | 'after-periods' | 'end-date' | 'review-days' | 'pattern';

export type SetupPreview = {
  readonly current: string;
  readonly next: string | null;
  readonly nextOpens: string | null;
};

export type ValidSetup = {
  readonly series: Series;
  readonly reviewDays: PositiveInt;
  readonly pattern: NamingPattern;
  readonly preview: SetupPreview;
};

export type SetupResult =
  | ({ readonly kind: 'valid' } & ValidSetup)
  | { readonly kind: 'invalid'; readonly problems: NonEmpty<SetupProblem> };

export const repeatsOptions: readonly { readonly value: Repeats; readonly label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'half-yearly', label: 'Half-yearly' },
  { value: 'yearly', label: 'Yearly' },
  { value: 'custom', label: 'Custom' },
];

export const unitOptions: readonly { readonly value: CustomUnit; readonly label: string }[] = [
  { value: 'day', label: 'days' },
  { value: 'week', label: 'weeks' },
  { value: 'month', label: 'months' },
  { value: 'quarter', label: 'quarters' },
  { value: 'year', label: 'years' },
];

export const problemText: Readonly<Record<SetupProblem, string>> = {
  every: 'Enter a whole number of 1 or more.',
  start: 'Pick a start date on or before today.',
  'after-periods': 'Enter a whole number of 1 or more.',
  'end-date': 'Pick an end date after today.',
  'review-days': 'Enter a whole number of days, 1 or more.',
  pattern: 'Include {period} in the name.',
};

export const defaultSetupForm = (today: Day): SetupForm => ({
  repeats: 'quarterly',
  every: '2',
  unit: 'week',
  start: isoOfDay(today),
  ends: 'never',
  afterPeriods: '4',
  endDate: '',
  reviewDays: '14',
  pattern: defaultNamingPattern,
});

const wholeNumber = (value: string): PositiveInt | null =>
  /^\s*\d+\s*$/.test(value) ? toPositiveInt(Number(value)) : null;

const cadenceOf = (form: SetupForm, today: Day): Cadence | 'every' | 'start' => {
  switch (form.repeats) {
    case 'monthly':
    case 'quarterly':
    case 'half-yearly':
    case 'yearly':
      return { kind: form.repeats };
    case 'custom': {
      const every = wholeNumber(form.every);
      if (every === null) {
        return 'every';
      }
      const start = dayOfIso(form.start);
      return start === null || start > today ? 'start' : { kind: 'custom', every, unit: form.unit, start };
    }
  }
};

const endRuleOf = (form: SetupForm, today: Day): EndRule | 'after-periods' | 'end-date' => {
  switch (form.ends) {
    case 'never':
      return { kind: 'never' };
    case 'after': {
      const periods = wholeNumber(form.afterPeriods);
      return periods === null ? 'after-periods' : { kind: 'after', periods };
    }
    case 'on': {
      const date = dayOfIso(form.endDate);
      return date === null || date <= today ? 'end-date' : { kind: 'on', date };
    }
  }
};

export const previewOf = (series: Series, pattern: NamingPattern, baseName: string): SetupPreview => {
  const next = nextPeriod(series, series.first);
  return {
    current: epicName(pattern, baseName, periodLabel(series.cadence, series.first)),
    next: next === null ? null : epicName(pattern, baseName, periodLabel(series.cadence, next)),
    nextOpens: next === null ? null : formatDay(periodStart(series.cadence, next)),
  };
};

export const readSetup = (form: SetupForm, baseName: string, today: Day): SetupResult => {
  const cadence = cadenceOf(form, today);
  const ends = endRuleOf(form, today);
  const reviewDays = wholeNumber(form.reviewDays);
  const pattern = toNamingPattern(form.pattern.trim());
  if (typeof cadence === 'string' || typeof ends === 'string' || reviewDays === null || pattern === null) {
    const problems: readonly SetupProblem[] = [
      ...(typeof cadence === 'string' ? [cadence] : []),
      ...(typeof ends === 'string' ? [ends] : []),
      ...(reviewDays === null ? ['review-days' as const] : []),
      ...(pattern === null ? ['pattern' as const] : []),
    ];
    const [first = 'pattern', ...rest] = problems;
    return { kind: 'invalid', problems: [first, ...rest] };
  }
  const series: Series = { cadence, first: periodIndexOf(cadence, today), ends };
  return { kind: 'valid', series, reviewDays, pattern, preview: previewOf(series, pattern, baseName) };
};
