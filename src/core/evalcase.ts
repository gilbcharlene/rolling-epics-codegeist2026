import { z } from 'zod';
import { dayOf } from './period';
import { buildPrompt, parseAgentSignals, promptVersion, type Prompt } from './prompt';
import { toDay, toIssueKey, type Day, type IssueKey, type Ticket } from './types';

const evalToday = dayOf(2027, 1, 1);

const snapshotTicketSchema = z.object({
  key: z.string(),
  summary: z.string(),
  description: z.string().default(''),
  type: z.string().default('Task'),
  status: z.enum(['not-started', 'in-progress', 'done']).default('not-started'),
  labels: z.array(z.string()).default([]),
  links: z.array(z.string()).default([]),
  duplicates: z.array(z.string()).default([]),
  reporter: z.string().default(''),
  createdDaysAgo: z.number().int().nonnegative().default(200),
  updatedDaysAgo: z.number().int().nonnegative().default(150),
});

export const snapshotSchema = z.object({
  candidates: z.array(snapshotTicketSchema).min(1).max(20),
  others: z.array(snapshotTicketSchema).max(40).default([]),
});

export type Snapshot = z.infer<typeof snapshotSchema>;

const dayBefore = (days: number): Day => toDay(evalToday - days) ?? evalToday;

const keyOf = (value: string): IssueKey => {
  const key = toIssueKey(value);
  if (key === null) {
    throw new Error(`Not an issue key: ${value}`);
  }
  return key;
};

const ticketOf = (raw: z.infer<typeof snapshotTicketSchema>): Ticket => ({
  key: keyOf(raw.key),
  issueType: raw.type,
  bucket: raw.status,
  summary: raw.summary,
  description: raw.description,
  estimate: null,
  created: dayBefore(raw.createdDaysAgo),
  updated: dayBefore(raw.updatedDaysAgo),
  lowestPriority: false,
  sprintEnd: null,
  votes: 0,
  watchers: 1,
  labels: raw.labels,
  links: [...raw.links, ...raw.duplicates].flatMap((link) => toIssueKey(link) ?? []),
  duplicates: raw.duplicates.flatMap((link) => toIssueKey(link) ?? []),
  reporter: { accountId: raw.reporter, active: true },
});

export type EvalResult = {
  readonly model: string;
  readonly promptVersion: string;
  readonly valid: boolean;
  readonly invalidReason: string | null;
  readonly dropped: number;
  readonly tickets: readonly { readonly key: string; readonly signals: readonly { readonly letter: string; readonly evidence: string; readonly relatedKey: string | null }[] }[];
  readonly raw: string;
};

export const evaluateSnapshot = async (snapshot: Snapshot, model: string, complete: (prompt: Prompt) => Promise<string>): Promise<EvalResult> => {
  const candidates = snapshot.candidates.map(ticketOf);
  const others = snapshot.others.map(ticketOf);
  const raw = await complete(buildPrompt(candidates, others));
  const parsed = parseAgentSignals(raw, candidates, others);
  const base = { model, promptVersion, raw };
  if (parsed.kind === 'invalid') {
    return { ...base, valid: false, invalidReason: parsed.reason, dropped: 0, tickets: [] };
  }
  return {
    ...base,
    valid: true,
    invalidReason: null,
    dropped: parsed.dropped,
    tickets: candidates.map((ticket) => ({
      key: ticket.key,
      signals: (parsed.signals.get(ticket.key) ?? []).map((signal) => ({
        letter: signal.letter,
        evidence: signal.evidence,
        relatedKey: signal.letter === 'S' ? signal.by : signal.letter === 'E' ? signal.at : null,
      })),
    })),
  };
};
