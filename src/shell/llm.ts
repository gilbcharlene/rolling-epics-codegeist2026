import { buildPrompt, parseAgentSignals } from '../core/prompt';
import type { IssueKey, Signal, Ticket } from '../core/types';
import type { LlmPort } from './ports';

const batchSize = 20;

export type JudgmentResult = {
  readonly signals: ReadonlyMap<IssueKey, readonly Signal[]>;
  readonly failedBatches: number;
  readonly dropped: number;
};

export const judge = async (llm: LlmPort, candidates: readonly Ticket[], others: readonly Ticket[]): Promise<JudgmentResult> => {
  const signals = new Map<IssueKey, readonly Signal[]>();
  let failedBatches = 0;
  let dropped = 0;
  for (let start = 0; start < candidates.length; start += batchSize) {
    const batch = candidates.slice(start, start + batchSize);
    const context = [...candidates.slice(0, start), ...candidates.slice(start + batchSize), ...others];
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
