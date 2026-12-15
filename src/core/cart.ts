import { formulaFor, type FormulaOverrides } from './eligibility';
import { eligibilityOf } from './mustie';
import { protectionOf } from './protect';
import { assess, type Assessment, type RolloverHistory } from './recommend';
import { isOpen, type Cadence, type MustieLetter, type Day, type IssueKey, type PeriodIndex, type Signal, type Ticket } from './types';

export type CartItem = Assessment & {
  readonly summary: string;
  readonly issueType: string;
  readonly reporter: string;
  readonly rolloverCount: number;
};

export type Cart = {
  readonly period: PeriodIndex;
  readonly epic: IssueKey;
  readonly builtOn: Day;
  readonly items: readonly CartItem[];
};

export type CartInput = {
  readonly cadence: Cadence;
  readonly period: PeriodIndex;
  readonly epic: IssueKey;
  readonly today: Day;
  readonly windowCloses: Day;
  readonly overrides: FormulaOverrides;
  readonly children: readonly Ticket[];
  readonly related: readonly Ticket[];
  readonly history: ReadonlyMap<IssueKey, RolloverHistory>;
  readonly agentSignals: ReadonlyMap<IssueKey, readonly Signal[]>;
};

const agentLetters: ReadonlySet<MustieLetter> = new Set(['M', 'S', 'T', 'E']);

const contextOf = (input: CartInput) => {
  const snapshot = new Map([...input.related, ...input.children].map((ticket) => [ticket.key, ticket]));
  return {
    cadence: input.cadence,
    reviewed: input.period,
    today: input.today,
    windowCloses: input.windowCloses,
    overrides: input.overrides,
    snapshot,
    history: input.history,
    agentSignals: input.agentSignals,
  };
};

export const judgmentCandidates = (input: CartInput): readonly Ticket[] => {
  const context = contextOf(input);
  return input.children.filter(isOpen).filter((ticket) => {
    const formula = formulaFor(ticket.issueType, input.overrides);
    return (
      formula.checks.some((letter) => agentLetters.has(letter)) &&
      eligibilityOf(ticket, { cadence: input.cadence, today: input.today, formula }).eligible &&
      protectionOf(ticket, context) === null
    );
  });
};

export const buildCart = (input: CartInput): Cart => {
  const context = contextOf(input);
  const items = input.children.filter(isOpen).map(
    (ticket): CartItem => ({
      ...assess(ticket, context),
      summary: ticket.summary,
      issueType: ticket.issueType,
      reporter: ticket.reporter.accountId,
      rolloverCount: input.history.get(ticket.key)?.count ?? 0,
    }),
  );
  return { period: input.period, epic: input.epic, builtOn: input.today, items };
};

export const cartItem = (cart: Cart, key: IssueKey): CartItem | undefined =>
  cart.items.find((item) => item.key === key);
