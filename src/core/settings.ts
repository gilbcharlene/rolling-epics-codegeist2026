import { formulaFor, type Formula, type FormulaOverrides, type Limit } from './eligibility';
import { dayOfIso, isoOfDay, toNamingPattern, type NamingPattern } from './period';
import { planAheadChoices, type PlanAhead, type RollingConfig } from './record';
import { toPositiveInt, type Day, type EndRule, type NonEmpty, type PositiveInt } from './types';

export const editableIssueTypes = ['Bug', 'Story', 'Task', 'Spike'] as const;

export type EditableIssueType = (typeof editableIssueTypes)[number];

export type LimitChoice = 'skip' | '1' | '2' | '3' | '4' | '6' | '8';

export const limitOptions: readonly { readonly value: LimitChoice; readonly label: string }[] = [
  { value: 'skip', label: 'No limit' },
  { value: '1', label: '1 period' },
  { value: '2', label: '2 periods' },
  { value: '3', label: '3 periods' },
  { value: '4', label: '4 periods' },
  { value: '6', label: '6 periods' },
  { value: '8', label: '8 periods' },
];

export type EligibilityChoice = {
  readonly issueType: EditableIssueType;
  readonly maxAge: string;
  readonly maxUntouched: string;
};

export type AheadChoice = '0' | '1' | '2' | '3' | '4';

export type SettingsForm = {
  readonly ends: 'never' | 'after' | 'on';
  readonly afterPeriods: string;
  readonly endDate: string;
  readonly reviewDays: string;
  readonly pattern: string;
  readonly ahead: AheadChoice;
  readonly closeStatus: string | null;
  readonly eligibility: readonly EligibilityChoice[];
};

export type SettingsProblem = 'after-periods' | 'end-date' | 'review-days' | 'pattern';

export const settingsProblemText: Readonly<Record<SettingsProblem, string>> = {
  'after-periods': 'Enter a whole number of 1 or more.',
  'end-date': 'Pick an end date after today.',
  'review-days': 'Enter a whole number of days, 1 or more.',
  pattern: 'Include {period} in the name.',
};

export type SettingsUpdate = {
  readonly ends: EndRule;
  readonly reviewDays: PositiveInt;
  readonly pattern: NamingPattern;
  readonly ahead: PlanAhead;
  readonly closeStatus: string | null;
  readonly overrides: FormulaOverrides;
};

export type SettingsResult =
  | ({ readonly kind: 'valid' } & SettingsUpdate)
  | { readonly kind: 'invalid'; readonly problems: NonEmpty<SettingsProblem> };

const limitValue = (limit: Limit): string => (limit.kind === 'skip' ? 'skip' : String(limit.periods));

const parseLimitChoice = (value: string, fallback: Limit): Limit => {
  if (value === 'skip') {
    return { kind: 'skip' };
  }
  const parsed = /^\d+$/.test(value) ? toPositiveInt(Number(value)) : null;
  return parsed === null ? fallback : { kind: 'periods', periods: parsed };
};

export const settingsFormOf = (config: RollingConfig): SettingsForm => ({
  ends: config.series.ends.kind,
  afterPeriods: config.series.ends.kind === 'after' ? String(config.series.ends.periods) : '4',
  endDate: config.series.ends.kind === 'on' ? isoOfDay(config.series.ends.date) : '',
  reviewDays: String(config.reviewDays),
  pattern: config.pattern,
  ahead: String(config.ahead) as AheadChoice,
  closeStatus: config.closeStatus,
  eligibility: editableIssueTypes.map((issueType) => {
    const formula = formulaFor(issueType, config.overrides);
    return { issueType, maxAge: limitValue(formula.maxAge), maxUntouched: limitValue(formula.maxUntouched) };
  }),
});

const wholeNumber = (value: string): PositiveInt | null =>
  /^\s*\d+\s*$/.test(value) ? toPositiveInt(Number(value)) : null;

const endRuleOf = (form: SettingsForm, today: Day): EndRule | 'after-periods' | 'end-date' => {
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

const aheadOf = (value: string): PlanAhead => planAheadChoices.find((count) => String(count) === value) ?? 0;

const overridesOf = (existing: FormulaOverrides, choices: readonly EligibilityChoice[]): FormulaOverrides => {
  const next: Record<string, Formula> = {};
  for (const [key, value] of Object.entries(existing)) {
    if (value !== undefined) {
      next[key] = value;
    }
  }
  for (const choice of choices) {
    const current = formulaFor(choice.issueType, existing);
    const maxAge = parseLimitChoice(choice.maxAge, current.maxAge);
    const maxUntouched = parseLimitChoice(choice.maxUntouched, current.maxUntouched);
    next[choice.issueType.toLowerCase()] = { maxAge, maxUntouched, checks: current.checks };
  }
  return next;
};

export const readSettings = (form: SettingsForm, existing: RollingConfig, today: Day): SettingsResult => {
  const ends = endRuleOf(form, today);
  const reviewDays = wholeNumber(form.reviewDays);
  const pattern = toNamingPattern(form.pattern.trim());
  if (typeof ends === 'string' || reviewDays === null || pattern === null) {
    const problems: readonly SettingsProblem[] = [
      ...(typeof ends === 'string' ? [ends] : []),
      ...(reviewDays === null ? ['review-days' as const] : []),
      ...(pattern === null ? ['pattern' as const] : []),
    ];
    const [first = 'pattern', ...rest] = problems;
    return { kind: 'invalid', problems: [first, ...rest] };
  }
  return {
    kind: 'valid',
    ends,
    reviewDays,
    pattern,
    ahead: aheadOf(form.ahead),
    closeStatus: form.closeStatus,
    overrides: overridesOf(existing.overrides, form.eligibility),
  };
};
