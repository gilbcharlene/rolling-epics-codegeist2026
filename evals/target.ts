import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicVertex } from '@anthropic-ai/vertex-sdk';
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

type CreateMessage = (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;

const clientFromEnv = (): CreateMessage => {
  const project = process.env['ANTHROPIC_VERTEX_PROJECT_ID'];
  if (project === undefined || project === '') {
    const client = new Anthropic();
    return (params) => client.messages.create(params);
  }
  const client = new AnthropicVertex({ projectId: project, region: process.env['CLOUD_ML_REGION'] ?? 'global' });
  return (params) => client.messages.create(params);
};

const callClaude = async (create: CreateMessage, prompt: Prompt): Promise<string> => {
  const response = await create({
    model: evalModel,
    max_tokens: 4000,
    system: prompt.system,
    messages: [{ role: 'user', content: prompt.user }],
  });
  return response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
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
  const complete =
    mock === undefined
      ? (prompt: Prompt) => callClaude(clientFromEnv(), prompt)
      : () => Promise.resolve(mock);
  process.stdout.write(`${JSON.stringify(await evaluateSnapshot(snapshot, complete))}\n`);
};

if (process.argv[1]?.endsWith('target.ts') === true) {
  await main();
}
