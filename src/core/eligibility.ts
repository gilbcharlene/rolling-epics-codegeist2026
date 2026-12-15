import { mustieLetters, mustieNames, toPositiveInt, type MustieLetter, type PositiveInt } from './types';

export type Limit = { readonly kind: 'skip' } | { readonly kind: 'periods'; readonly periods: PositiveInt };

export type Formula = {
  readonly maxAge: Limit;
  readonly maxUntouched: Limit;
  readonly checks: readonly MustieLetter[];
};

export type FormulaOverrides = Readonly<Partial<Record<string, Formula>>>;

export type Ages = { readonly agePeriods: number; readonly untouchedPeriods: number };

export type Eligibility = { readonly eligible: boolean; readonly tooOld: boolean; readonly stale: boolean };

const canonical = (letters: Iterable<MustieLetter>): readonly MustieLetter[] => {
  const chosen = new Set(letters);
  return mustieLetters.filter((letter) => chosen.has(letter));
};

const parseLimit = (text: string): Limit | null => {
  if (text === 'X') {
    return { kind: 'skip' };
  }
  if (!/^[1-9][0-9]*$/.test(text)) {
    return null;
  }
  const periods = toPositiveInt(Number(text));
  return periods === null ? null : { kind: 'periods', periods };
};

const isMustieLetter = (value: string): value is MustieLetter =>
  mustieLetters.some((letter) => letter === value);

const parseChecks = (text: string): readonly MustieLetter[] | null => {
  const letters = text === 'MUSTIE' ? [...mustieLetters] : text.split(',').map((part) => part.trim());
  if (letters.length === 0 || !letters.every(isMustieLetter)) {
    return null;
  }
  return canonical(letters);
};

export const parseFormula = (text: string): Formula | null => {
  const parts = text.split('/').map((part) => part.trim());
  if (parts.length !== 3) {
    return null;
  }
  const [age, untouched, checks] = parts;
  if (age === undefined || untouched === undefined || checks === undefined) {
    return null;
  }
  const maxAge = parseLimit(age);
  const maxUntouched = parseLimit(untouched);
  const parsedChecks = parseChecks(checks);
  return maxAge === null || maxUntouched === null || parsedChecks === null
    ? null
    : { maxAge, maxUntouched, checks: parsedChecks };
};

const limitText = (limit: Limit): string => (limit.kind === 'skip' ? 'X' : String(limit.periods));

const checksText = (checks: readonly MustieLetter[]): string =>
  checks.length === mustieLetters.length ? 'MUSTIE' : canonical(checks).join(', ');

export const formatFormula = (formula: Formula): string =>
  `${limitText(formula.maxAge)} / ${limitText(formula.maxUntouched)} / ${checksText(formula.checks)}`;

const limitWords = (limit: Limit): string => {
  if (limit.kind === 'skip') {
    return 'No limit';
  }
  return limit.periods === 1 ? '1 period' : `${String(limit.periods)} periods`;
};

export const describeFormula = (formula: Formula): string => {
  const checks = formula.checks.length === mustieLetters.length ? 'All MUSTIE' : canonical(formula.checks).join(', ');
  return `${limitWords(formula.maxAge)} · ${limitWords(formula.maxUntouched)} · ${checks}`;
};

const preset = (text: string): Formula => {
  const formula = parseFormula(text);
  if (formula === null) {
    throw new Error(`Invalid preset formula: ${text}`);
  }
  return formula;
};

export const presets = {
  bug: preset('X / 1 / MUSTIE'),
  story: preset('4 / 2 / MUSTIE'),
  task: preset('X / 2 / MUSTIE'),
  spike: preset('1 / 1 / T, I'),
  fallback: preset('X / 2 / MUSTIE'),
} as const;

export type EligibilityRow = { readonly issueType: string; readonly olderThan: string; readonly untouchedFor: string; readonly checks: string };

const checksWords = (checks: readonly MustieLetter[]): string =>
  checks.length === mustieLetters.length ? 'All MUSTIE' : canonical(checks).map((letter) => mustieNames[letter]).join(', ');

export const eligibilityRows: readonly EligibilityRow[] = (
  [
    ['Bug', presets.bug],
    ['Story', presets.story],
    ['Task', presets.task],
    ['Spike', presets.spike],
    ['Other types', presets.fallback],
  ] as const
).map(([issueType, formula]) => ({
  issueType,
  olderThan: limitWords(formula.maxAge),
  untouchedFor: limitWords(formula.maxUntouched),
  checks: checksWords(formula.checks),
}));

const presetFor = (issueType: string): Formula => {
  switch (issueType.trim().toLowerCase()) {
    case 'bug':
      return presets.bug;
    case 'story':
      return presets.story;
    case 'task':
      return presets.task;
    case 'spike':
      return presets.spike;
    default:
      return presets.fallback;
  }
};

export const formulaFor = (issueType: string, overrides: FormulaOverrides): Formula =>
  overrides[issueType.trim().toLowerCase()] ?? presetFor(issueType);

const exceeds = (limit: Limit, periods: number): boolean => limit.kind === 'periods' && periods >= limit.periods;

export const evaluate = (formula: Formula, ages: Ages): Eligibility => {
  const tooOld = exceeds(formula.maxAge, ages.agePeriods);
  const stale = exceeds(formula.maxUntouched, ages.untouchedPeriods);
  const unlimited = formula.maxAge.kind === 'skip' && formula.maxUntouched.kind === 'skip';
  return { eligible: unlimited || tooOld || stale, tooOld, stale };
};
