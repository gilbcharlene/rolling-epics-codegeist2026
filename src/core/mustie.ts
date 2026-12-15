import { evaluate, type Eligibility, type Formula } from './eligibility';
import { elapsedPeriods } from './period';
import { mustieLetters, type Cadence, type Day, type MustieLetter, type Signal, type Ticket } from './types';

export type RuleContext = { readonly cadence: Cadence; readonly today: Day; readonly formula: Formula };

const ruleLetters: ReadonlySet<MustieLetter> = new Set(['U', 'T', 'I']);
const agentLetters: ReadonlySet<MustieLetter> = new Set(['M', 'S', 'T', 'E']);

const acceptanceCriteriaPattern = /acceptance criteria|definition of done|\bAC:|given\b[\s\S]*\bwhen\b[\s\S]*\bthen\b/i;

export const eligibilityOf = (ticket: Ticket, context: RuleContext): Eligibility =>
  evaluate(context.formula, {
    agePeriods: elapsedPeriods(context.cadence, ticket.created, context.today),
    untouchedPeriods: elapsedPeriods(context.cadence, ticket.updated, context.today),
  });

export const missingDetails = (ticket: Ticket): readonly string[] => {
  const hasDescription = ticket.description.trim().length > 0;
  return [
    ...(hasDescription ? [] : ['description']),
    ...(acceptanceCriteriaPattern.test(ticket.description) ? [] : ['acceptance criteria']),
    ...(ticket.estimate === null ? ['estimate'] : []),
  ];
};

const listWords = (items: readonly string[]): string => {
  if (items.length <= 1) {
    return items.join('');
  }
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1] ?? ''}`;
};

export const stillWanted = (ticket: Ticket): boolean => ticket.votes >= 1 || ticket.watchers >= 3;

const countWords = (count: number, one: string): string => `${String(count)} ${one}${count === 1 ? '' : 's'}`;

export const wantedEvidence = (ticket: Ticket): string =>
  `Still wanted: ${[countWords(ticket.watchers, 'watcher'), countWords(ticket.votes, 'vote')].join(', ')}.`;

const periodsWords = (periods: number): string => (periods === 1 ? '1 period' : `${String(periods)} periods`);

const uglySignal = (ticket: Ticket, context: RuleContext): Signal | null => {
  if (elapsedPeriods(context.cadence, ticket.created, context.today) < 1) {
    return null;
  }
  const missing = missingDetails(ticket);
  const ugly = missing.includes('description') || (missing.includes('acceptance criteria') && missing.includes('estimate'));
  return ugly ? { letter: 'U', source: 'rule', evidence: `no ${listWords(missing)}` } : null;
};

const trivialSignal = (ticket: Ticket): Signal | null =>
  ticket.lowestPriority && ticket.votes === 0 && ticket.watchers <= 1 && ticket.links.length === 0
    ? { letter: 'T', source: 'rule', evidence: 'lowest priority, no votes, watchers or links' }
    : null;

const irrelevantSignal = (ticket: Ticket, context: RuleContext, eligibility: Eligibility): Signal | null => {
  const reasons = [
    ...(eligibility.stale && !stillWanted(ticket)
      ? [`untouched for ${periodsWords(elapsedPeriods(context.cadence, ticket.updated, context.today))}`]
      : []),
    ...(ticket.reporter.active ? [] : ['reporter is deactivated']),
  ];
  return reasons.length === 0 ? null : { letter: 'I', source: 'rule', evidence: reasons.join(', ') };
};

const byLetterOrder = (left: Signal, right: Signal): number =>
  mustieLetters.indexOf(left.letter) - mustieLetters.indexOf(right.letter);

export const ruleSignals = (ticket: Ticket, context: RuleContext): readonly Signal[] => {
  const eligibility = eligibilityOf(ticket, context);
  if (!eligibility.eligible) {
    return [];
  }
  const checks = new Set(context.formula.checks);
  return [uglySignal(ticket, context), trivialSignal(ticket), irrelevantSignal(ticket, context, eligibility)].filter(
    (signal): signal is Signal => signal !== null && checks.has(signal.letter),
  );
};

export const mergeSignals = (
  rules: readonly Signal[],
  agent: readonly Signal[],
  checks: readonly MustieLetter[],
): readonly Signal[] => {
  const allowed = new Set(checks);
  const merged = new Map<MustieLetter, Signal>();
  for (const signal of rules) {
    if (allowed.has(signal.letter) && ruleLetters.has(signal.letter) && signal.source === 'rule') {
      merged.set(signal.letter, signal);
    }
  }
  for (const signal of agent) {
    if (allowed.has(signal.letter) && agentLetters.has(signal.letter) && signal.source === 'agent' && !merged.has(signal.letter)) {
      merged.set(signal.letter, signal);
    }
  }
  return [...merged.values()].sort(byLetterOrder);
};
