import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { dayOf } from '../src/core/period';
import { buildPrompt, parseAgentSignals, promptVersion, type Prompt } from '../src/core/prompt';
import { toDay, toIssueKey, type Day, type IssueKey, type Ticket } from '../src/core/types';

export const evalModel = 'claude-haiku-5-5';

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

const replySchema = z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })) });

const callClaude = async (prompt: Prompt, apiKey: string): Promise<string> => {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: evalModel, max_tokens: 4000, system: prompt.system, messages: [{ role: 'user', content: prompt.user }] }),
  });
  if (!response.ok) {
    throw new Error(`Anthropic API returned ${String(response.status)}`);
  }
  return replySchema
    .parse(await response.json())
    .content.map((part) => part.text ?? '')
    .join('');
};

export type EvalResult = {
  readonly model: string;
  readonly promptVersion: string;
  readonly valid: boolean;
  readonly invalidReason: string | null;
  readonly dropped: number;
  readonly tickets: readonly { readonly key: string; readonly signals: readonly { readonly letter: string; readonly evidence: string; readonly relatedKey: string | null }[] }[];
  readonly raw: string;
};

export const evaluateSnapshot = async (snapshot: Snapshot, complete: (prompt: Prompt) => Promise<string>): Promise<EvalResult> => {
  const candidates = snapshot.candidates.map(ticketOf);
  const others = snapshot.others.map(ticketOf);
  const raw = await complete(buildPrompt(candidates, others));
  const parsed = parseAgentSignals(raw, candidates, others);
  const base = { model: evalModel, promptVersion, raw };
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

const main = async (): Promise<void> => {
  const snapshot = snapshotSchema.parse(JSON.parse(readFileSync(0, 'utf8')));
  const mock = process.env['EVAL_MOCK_REPLY'];
  const apiKey = process.env['ANTHROPIC_API_KEY'];
  const complete =
    mock !== undefined
      ? () => Promise.resolve(mock)
      : (prompt: Prompt) => {
          if (apiKey === undefined || apiKey === '') {
            throw new Error('Set ANTHROPIC_API_KEY, or EVAL_MOCK_REPLY for a dry run.');
          }
          return callClaude(prompt, apiKey);
        };
  process.stdout.write(`${JSON.stringify(await evaluateSnapshot(snapshot, complete))}\n`);
};

if (process.argv[1]?.endsWith('target.ts') === true) {
  await main();
}
