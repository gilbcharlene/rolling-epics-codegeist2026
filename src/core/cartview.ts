import type { DecisionRequest } from './apply';
import type { CartItem } from './cart';
import { formatDay, periodRange } from './period';
import { noteOf, primaryReason } from './recommend';
import { decisionFor, type PeriodRecord } from './record';
import { assertNever, mustieLetters, mustieNames, type Cadence, type Day, type InProgressDecision, type IssueKey, type MustieLetter, type PositiveInt } from './types';

export type Choice = 'roll-over' | 'stay' | 'weed';
export type Filter = 'all' | Choice;
export type ReviewerWeed = `weed:${MustieLetter}`;
export type DraftChoice = Choice | ReviewerWeed;

export const reviewerWeeds: readonly ReviewerWeed[] = mustieLetters.map((letter) => `weed:${letter}` as const);

export const isDraftChoice = (value: unknown): value is DraftChoice =>
  value === 'roll-over' || value === 'stay' || value === 'weed' || reviewerWeeds.some((each) => each === value);

export const reviewerLetter = (draft: DraftChoice): MustieLetter | null =>
  mustieLetters.find((letter) => draft === `weed:${letter}`) ?? null;

export const baseChoice = (draft: DraftChoice): Choice => (reviewerLetter(draft) === null ? (draft as Choice) : 'weed');

export const draftLabel = (draft: DraftChoice): string => {
  const letter = reviewerLetter(draft);
  return letter === null ? choiceLabels[baseChoice(draft)] : `Weed · ${mustieNames[letter]}`;
};

export const choiceLabels: Readonly<Record<Choice, string>> = { 'roll-over': 'Roll over', stay: 'Stay', weed: 'Weed' };
export const filters: readonly Filter[] = ['all', 'weed', 'roll-over', 'stay'];
export const filterLabels: Readonly<Record<Filter, string>> = { all: 'All', ...choiceLabels };

export type ReasonTag = { readonly letter: MustieLetter; readonly name: string; readonly byAgent: boolean };

export type CartRow = {
  readonly key: IssueKey;
  readonly summary: string;
  readonly issueType: string;
  readonly recommended: Choice;
  readonly choices: readonly Choice[];
  readonly options: readonly DraftChoice[];
  readonly applied: Choice | null;
  readonly tags: readonly ReasonTag[];
  readonly why: string;
  readonly history: string;
};

export type ReviewWindow = { readonly closes: Day; readonly closesOn: string; readonly daysLeft: number };

export const choiceOf = (decision: InProgressDecision): Choice => {
  switch (decision.kind) {
    case 'roll-over':
      return 'roll-over';
    case 'stay':
      return 'stay';
    case 'weed':
      return 'weed';
    default:
      return assertNever(decision);
  }
};

export const choicesFor = (item: CartItem): readonly Choice[] => {
  const weed: readonly Choice[] = item.reasons.length > 0 ? ['weed'] : [];
  return item.bucket === 'in-progress' ? ['stay', 'roll-over', ...weed] : ['roll-over', ...weed];
};

export const optionsFor = (item: CartItem): readonly DraftChoice[] => {
  const choices = choicesFor(item);
  return choices.includes('weed') ? choices : [...choices, ...reviewerWeeds];
};

const historyOf = (count: number): string => {
  if (count === 0) {
    return '';
  }
  return count === 1 ? 'Rolled over once' : `Rolled over ${String(count)} times`;
};

const sentence = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed === '') {
    return '';
  }
  const capital = `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`;
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
};

export const cartRow = (period: PeriodRecord, item: CartItem): CartRow => {
  const applied = decisionFor(period, item.key);
  return {
    key: item.key,
    summary: item.summary,
    issueType: item.issueType,
    recommended: choiceOf(item.recommended),
    choices: choicesFor(item),
    options: optionsFor(item),
    applied: applied === undefined ? null : choiceOf(applied.decision),
    tags: item.reasons.map((reason) => ({ letter: reason.letter, name: mustieNames[reason.letter], byAgent: reason.source === 'agent' })),
    why: [...item.reasons.map((reason) => reason.evidence), ...item.evidence, noteOf(item)].map(sentence).filter((each) => each !== '').join(' '),
    history: historyOf(item.rolloverCount),
  };
};

type Recommended = { readonly recommended: Choice };

export const filterCounts = (rows: readonly Recommended[]): Readonly<Record<Filter, number>> => ({
  all: rows.length,
  weed: rows.filter((row) => row.recommended === 'weed').length,
  'roll-over': rows.filter((row) => row.recommended === 'roll-over').length,
  stay: rows.filter((row) => row.recommended === 'stay').length,
});

export const shownRows = <Row extends Recommended>(rows: readonly Row[], filter: Filter): readonly Row[] =>
  filter === 'all' ? rows : rows.filter((row) => row.recommended === filter);

export const reviewWindow = (cadence: Cadence, period: PeriodRecord, reviewDays: PositiveInt, today: Day): ReviewWindow => {
  const closes = (periodRange(cadence, period.period).end + reviewDays) as Day;
  return { closes, closesOn: formatDay(closes), daysLeft: Math.max(0, closes - today) };
};

export const requestFor = (item: CartItem, draft: DraftChoice, target?: IssueKey): DecisionRequest | null => {
  const letter = reviewerLetter(draft);
  if (letter !== null) {
    if (target !== undefined) {
      if (letter === 'S') {
        return { key: item.key, decision: { kind: 'weed', reason: { letter: 'S', source: 'reviewer', by: target } } };
      }
      if (letter === 'E') {
        return { key: item.key, decision: { kind: 'weed', reason: { letter: 'E', source: 'reviewer', at: target } } };
      }
      return null;
    }
    return { key: item.key, decision: { kind: 'weed', reason: { letter, source: 'reviewer' } } };
  }
  if (target !== undefined) {
    return null;
  }
  const choice = baseChoice(draft);
  switch (choice) {
    case 'roll-over':
      return { key: item.key, decision: { kind: 'roll-over' } };
    case 'stay':
      return item.bucket === 'in-progress' ? { key: item.key, decision: { kind: 'stay' } } : null;
    case 'weed': {
      const reason = item.recommended.kind === 'weed' ? item.recommended.reason : primaryReason(item.reasons);
      return reason === null ? null : { key: item.key, decision: { kind: 'weed', reason } };
    }
    default:
      return assertNever(choice);
  }
};

export type DecisionSummary = { readonly choice: Choice; readonly count: number };

export const decisionSummary = (choices: ReadonlyMap<string, Choice>): readonly DecisionSummary[] =>
  (['weed', 'roll-over', 'stay'] as const)
    .map((choice) => ({ choice, count: [...choices.values()].filter((each) => each === choice).length }))
    .filter((each) => each.count > 0);
