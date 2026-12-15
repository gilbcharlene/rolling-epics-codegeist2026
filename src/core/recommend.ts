import { formulaFor, type FormulaOverrides } from './eligibility';
import { eligibilityOf, mergeSignals, ruleSignals, stillWanted, wantedEvidence } from './mustie';
import { formatDay, periodLabel, periodStart } from './period';
import { protectionOf, type Protection } from './protect';
import {
  assertNever,
  type Cadence,
  type Day,
  type InProgressDecision,
  type IssueKey,
  type MustieLetter,
  type NotStartedDecision,
  type OpenTicket,
  type PeriodIndex,
  type Signal,
  type Ticket,
  type Weed,
} from './types';

export type RolloverHistory = { readonly count: number; readonly last: PeriodIndex };

export type RecommendContext = {
  readonly cadence: Cadence;
  readonly reviewed: PeriodIndex;
  readonly today: Day;
  readonly windowCloses: Day;
  readonly overrides: FormulaOverrides;
  readonly snapshot: ReadonlyMap<IssueKey, Ticket>;
  readonly history: ReadonlyMap<IssueKey, RolloverHistory>;
  readonly agentSignals: ReadonlyMap<IssueKey, readonly Signal[]>;
};

type AssessmentBase = {
  readonly key: IssueKey;
  readonly reasons: readonly Signal[];
  readonly protection: Protection | null;
  readonly evidence: readonly string[];
  readonly sprintEnd: Day | null;
};

export type NotStartedAssessment = AssessmentBase & {
  readonly bucket: 'not-started';
  readonly recommended: NotStartedDecision;
};

export type InProgressAssessment = AssessmentBase & {
  readonly bucket: 'in-progress';
  readonly recommended: InProgressDecision;
};

export type Assessment = NotStartedAssessment | InProgressAssessment;

const weedPriority: readonly MustieLetter[] = ['S', 'E', 'M', 'I', 'U', 'T'];

export const primaryReason = (reasons: readonly Signal[]): Signal | null => {
  for (const letter of weedPriority) {
    const match = reasons.find((signal) => signal.letter === letter);
    if (match !== undefined) {
      return match;
    }
  }
  return null;
};

const timesWords = (count: number): string => {
  switch (count) {
    case 1:
      return 'once';
    case 2:
      return 'twice';
    default:
      return `${String(count)} times`;
  }
};

export const rolloverEvidence = (cadence: Cadence, ticket: Ticket, history: RolloverHistory | undefined): string | null => {
  if (history === undefined || history.count < 1) {
    return null;
  }
  const rolledAt = periodStart(cadence, (history.last + 1) as PeriodIndex);
  const progress = ticket.updated < rolledAt ? ', with no progress since' : '';
  return `Already rolled over ${timesWords(history.count)}, at ${periodLabel(cadence, history.last)}${progress}.`;
};

export const assess = (ticket: OpenTicket, context: RecommendContext): Assessment => {
  const formula = formulaFor(ticket.issueType, context.overrides);
  const ruleContext = { cadence: context.cadence, today: context.today, formula };
  const eligibility = eligibilityOf(ticket, ruleContext);
  const reasons = eligibility.eligible
    ? mergeSignals(ruleSignals(ticket, ruleContext), context.agentSignals.get(ticket.key) ?? [], formula.checks)
    : [];
  const protection = protectionOf(ticket, context);
  const primary = protection === null ? primaryReason(reasons) : null;
  const weed: Weed | null = primary === null ? null : { kind: 'weed', reason: primary };
  const rolled = rolloverEvidence(context.cadence, ticket, context.history.get(ticket.key));
  const evidence = [
    ...(rolled === null ? [] : [rolled]),
    ...(eligibility.stale && stillWanted(ticket) ? [wantedEvidence(ticket)] : []),
  ];
  const base = { key: ticket.key, reasons, protection, evidence, sprintEnd: ticket.sprintEnd };
  const finishesInWindow = ticket.sprintEnd !== null && ticket.sprintEnd < context.windowCloses;
  switch (ticket.bucket) {
    case 'not-started':
      return { ...base, bucket: 'not-started', recommended: weed ?? { kind: 'roll-over' } };
    case 'in-progress':
      return { ...base, bucket: 'in-progress', recommended: weed ?? (finishesInWindow ? { kind: 'stay' } : { kind: 'roll-over' }) };
    default:
      return assertNever(ticket.bucket);
  }
};

const protectionNote = (protection: Protection): string => {
  switch (protection.kind) {
    case 'keep-label':
      return 'Labeled keep.';
    case 'new':
      return 'Created this period.';
    case 'active-links':
      return `Linked work is active (${protection.keys.join(', ')}).`;
    default:
      return assertNever(protection);
  }
};

export const noteOf = (assessment: Assessment): string => {
  if (assessment.protection !== null) {
    return protectionNote(assessment.protection);
  }
  if (assessment.bucket === 'not-started' || assessment.recommended.kind === 'weed') {
    return '';
  }
  return assessment.sprintEnd !== null && assessment.recommended.kind === 'stay'
    ? `In a sprint ending ${formatDay(assessment.sprintEnd)}.`
    : 'Active work.';
};
