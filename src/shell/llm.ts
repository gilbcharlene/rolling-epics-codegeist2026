import { matchTerms } from '../core/matches';
import { buildPrompt, parseAgentSignals } from '../core/prompt';
import type { IssueKey, Signal, Ticket } from '../core/types';
import type { LlmPort } from './ports';

const batchSize = 20;
export const maxContextTickets = 60;
const maxOtherDescription = 300;

export type JudgmentResult = {
  readonly signals: ReadonlyMap<IssueKey, readonly Signal[]>;
  readonly failedBatches: number;
  readonly dropped: number;
};

const summarizeOther = (ticket: Ticket): Ticket =>
  ticket.description.length <= maxOtherDescription
    ? ticket
    : { ...ticket, description: ticket.description.slice(0, maxOtherDescription) };

export const selectContext = (batch: readonly Ticket[], pool: readonly Ticket[], limit: number = maxContextTickets): readonly Ticket[] => {
  if (pool.length <= limit) {
    return pool.map(summarizeOther);
  }
  const linked = new Set<IssueKey>(batch.flatMap((ticket) => [...ticket.links, ...ticket.duplicates]));
  const batchTerms = new Set(batch.flatMap((ticket) => matchTerms(ticket.summary)));
  const scored = pool.map((ticket, index) => {
    const isLinked = linked.has(ticket.key);
    const shared = matchTerms(ticket.summary).filter((term) => batchTerms.has(term)).length;
    return { ticket, index, score: (isLinked ? 100 : 0) + shared };
  });
  scored.sort((left, right) => right.score - left.score || left.index - right.index);
  return scored.slice(0, limit).map(({ ticket }) => summarizeOther(ticket));
};

export const judge = async (llm: LlmPort, candidates: readonly Ticket[], others: readonly Ticket[]): Promise<JudgmentResult> => {
  const signals = new Map<IssueKey, readonly Signal[]>();
  let failedBatches = 0;
  let dropped = 0;
  for (let start = 0; start < candidates.length; start += batchSize) {
    const batch = candidates.slice(start, start + batchSize);
    const context = selectContext(batch, [...candidates.slice(0, start), ...candidates.slice(start + batchSize), ...others]);
    try {
      const parsed = parseAgentSignals(await llm.complete(buildPrompt(batch, context)), batch, context);
      if (parsed.kind === 'invalid') {
        failedBatches += 1;
        continue;
      }
      dropped += parsed.dropped;
      for (const [key, value] of parsed.signals) {
        signals.set(key, value);
      }
    } catch {
      failedBatches += 1;
    }
  }
  return { signals, failedBatches, dropped };
};
