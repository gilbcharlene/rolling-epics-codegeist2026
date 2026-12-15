import { doc, mention, paragraph, text, type AdfInline } from './adf';
import { cartItem, type CartItem } from './cart';
import { periodLabel } from './period';
import { decisionFor, type AppliedDecision, type PeriodRecord, type PlanOp } from './record';
import {
  assertNever,
  mustieNames,
  type Cadence,
  type Day,
  type InProgressDecision,
  type IssueKey,
  type NonEmpty,
  type PeriodIndex,
  type Signal,
} from './types';

export type DecisionRequest = { readonly key: IssueKey; readonly decision: InProgressDecision };

export type ApplyInput = {
  readonly cadence: Cadence;
  readonly period: PeriodRecord;
  readonly next: { readonly period: PeriodIndex; readonly name: string } | null;
  readonly approver: string;
  readonly today: Day;
  readonly requests: readonly DecisionRequest[];
};

export type ApplyProblemKind =
  | 'no-cart'
  | 'not-in-cart'
  | 'already-applied'
  | 'requested-twice'
  | 'stay-not-in-progress'
  | 'no-next-epic'
  | 'points-to-itself';

export type ApplyProblem = { readonly key: IssueKey; readonly problem: ApplyProblemKind };

export type ApplyResult =
  | { readonly kind: 'planned'; readonly ops: readonly PlanOp[] }
  | { readonly kind: 'rejected'; readonly problems: NonEmpty<ApplyProblem> };

export const weededLabel = (signal: Signal): string => `weeded-${mustieNames[signal.letter].toLowerCase()}`;

export const reasonText = (signal: Signal): string => {
  switch (signal.letter) {
    case 'S':
      return `Superseded by ${signal.by}`;
    case 'E':
      return `Elsewhere: ${signal.at}`;
    case 'M':
    case 'U':
    case 'T':
    case 'I':
      return `${mustieNames[signal.letter]}: ${signal.evidence}`;
    default:
      return assertNever(signal);
  }
};

const problemOf = (
  request: DecisionRequest,
  input: ApplyInput,
  item: CartItem | undefined,
  seen: ReadonlySet<IssueKey>,
): ApplyProblemKind | null => {
  if (input.period.cart === null) {
    return 'no-cart';
  }
  if (item === undefined) {
    return 'not-in-cart';
  }
  if (seen.has(request.key)) {
    return 'requested-twice';
  }
  if (decisionFor(input.period, request.key) !== undefined) {
    return 'already-applied';
  }
  switch (request.decision.kind) {
    case 'stay':
      return item.bucket === 'in-progress' ? null : 'stay-not-in-progress';
    case 'roll-over':
      return input.next === null ? 'no-next-epic' : null;
    case 'weed': {
      const reason = request.decision.reason;
      const target = reason.letter === 'S' ? reason.by : reason.letter === 'E' ? reason.at : null;
      return target === request.key ? 'points-to-itself' : null;
    }
    default:
      return assertNever(request.decision);
  }
};

const approvedBy = (approver: string): readonly AdfInline[] => [text(' Approved by '), mention(approver), text('.')];

const reporterNote = (item: CartItem, approver: string): readonly AdfInline[] =>
  item.reporter === approver || item.reporter === '' ? [] : [text(' Reporter: '), mention(item.reporter), text('.')];

const weedOps = (item: CartItem, reason: Signal, input: ApplyInput, label: string): readonly PlanOp[] => {
  const comment: PlanOp = {
    kind: 'comment',
    issue: item.key,
    purpose: 'decision',
    body: doc(
      paragraph(
        text(`Weeded at ${label} rollover. Reason: ${reasonText(reason)}.`),
        ...approvedBy(input.approver),
        ...reporterNote(item, input.approver),
      ),
    ),
  };
  const links: readonly PlanOp[] =
    reason.letter === 'S'
      ? [{ kind: 'link-issues', link: 'duplicate', from: item.key, to: reason.by }]
      : reason.letter === 'E'
        ? [{ kind: 'link-issues', link: 'relates', from: item.key, to: reason.at }]
        : [];
  return [
    comment,
    { kind: 'add-label', issue: item.key, label: weededLabel(reason) },
    ...links,
    { kind: 'close-ticket', issue: item.key, reason },
  ];
};

const rollOverOps = (item: CartItem, input: ApplyInput, label: string): readonly PlanOp[] => {
  if (input.next === null) {
    return [];
  }
  const ugly = item.reasons.find((signal) => signal.letter === 'U');
  return [
    {
      kind: 'comment',
      issue: item.key,
      purpose: 'decision',
      body: doc(
        paragraph(
          text(`Rolled over at ${label} rollover to ${input.next.name}.`),
          ...(ugly === undefined ? [] : [text(` Ugly: ${ugly.evidence}.`)]),
          ...approvedBy(input.approver),
        ),
      ),
    },
    { kind: 'move', issue: item.key, from: input.period.period, to: input.next.period },
  ];
};

const opsFor = (item: CartItem, decision: InProgressDecision, input: ApplyInput, label: string): readonly PlanOp[] => {
  switch (decision.kind) {
    case 'weed':
      return weedOps(item, decision.reason, input, label);
    case 'roll-over':
      return rollOverOps(item, input, label);
    case 'stay':
      return [];
    default:
      return assertNever(decision);
  }
};

export const planApply = (input: ApplyInput): ApplyResult => {
  const problems: ApplyProblem[] = [];
  const ops: PlanOp[] = [];
  const seen = new Set<IssueKey>();
  const label = periodLabel(input.cadence, input.period.period);
  for (const request of input.requests) {
    const item = input.period.cart === null ? undefined : cartItem(input.period.cart, request.key);
    const problem = problemOf(request, input, item, seen);
    seen.add(request.key);
    if (problem !== null || item === undefined) {
      problems.push({ key: request.key, problem: problem ?? 'not-in-cart' });
      continue;
    }
    const applied: AppliedDecision = { key: item.key, decision: request.decision, by: input.approver, on: input.today };
    ops.push(...opsFor(item, request.decision, input, label), {
      kind: 'record-decision',
      period: input.period.period,
      decision: applied,
    });
  }
  const [first, ...rest] = problems;
  return first === undefined ? { kind: 'planned', ops } : { kind: 'rejected', problems: [first, ...rest] };
};
