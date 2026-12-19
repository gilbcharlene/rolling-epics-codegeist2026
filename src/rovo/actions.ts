import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { agentApply, agentCart, agentExplain, agentFindMatches, agentHistory, agentPrepare, type AgentAnswer, type AgentDeps } from '../shell/agent';
import { ForgeJira, userRequester } from '../shell/jira';
import { KvsStore } from '../shell/store';
import { issueKeySchema } from '../shell/schemas';
import type { IssueKey } from '../core/types';

const keyText = z.string().trim().toUpperCase().pipe(issueKeySchema);

const jiraContextSchema = z.object({
  context: z.object({ jira: z.record(z.string(), z.unknown()).optional() }).optional(),
});

const urlSchema = z.url();

const invocationSchema = z.object({ principal: z.object({ accountId: z.string().min(1) }) });

type Invocation = { readonly deps: AgentDeps; readonly viewed: IssueKey | null };

const siteOf = (rawUrl: unknown): string => {
  const parsed = urlSchema.safeParse(rawUrl);
  return parsed.success ? new URL(parsed.data).origin : '';
};

const inputsSchema = z.object({ epicKey: z.unknown(), ticketKey: z.unknown(), decisions: z.unknown(), previewId: z.unknown() }).partial();

const readInputs = (payload: unknown): z.infer<typeof inputsSchema> => {
  const parsed = inputsSchema.safeParse(payload);
  return parsed.success ? parsed.data : {};
};

const invocation = (payload: unknown, context: unknown, typedEpic: unknown): Invocation | AgentAnswer => {
  const user = invocationSchema.safeParse(context);
  if (!user.success) {
    return { error: 'No signed-in user.' };
  }
  const jira = jiraContextSchema.safeParse(payload).data?.context?.jira;
  const fromContext = keyText.safeParse(jira?.['issueKey']);
  const fromInput = keyText.safeParse(typedEpic);
  const viewed = fromContext.success ? fromContext.data : fromInput.success ? fromInput.data : null;
  return {
    deps: {
      jira: new ForgeJira(userRequester),
      store: new KvsStore(),
      now: Date.now(),
      timeZone: 'UTC',
      accountId: user.data.principal.accountId,
      siteUrl: siteOf(jira?.['url']),
      newId: randomUUID,
    },
    viewed,
  };
};

const isInvocation = (value: Invocation | AgentAnswer): value is Invocation => 'deps' in value;

const needEpic = { error: 'Open a rolling epic, or name one, then ask again.' } as const;

const run = async (payload: unknown, context: unknown, answer: (call: Invocation & { readonly viewed: IssueKey }) => Promise<AgentAnswer>): Promise<AgentAnswer> => {
  const call = invocation(payload, context, readInputs(payload).epicKey);
  if (!isInvocation(call)) {
    return call;
  }
  const { viewed } = call;
  return viewed === null ? needEpic : answer({ ...call, viewed });
};

export const getCart = (payload: unknown, context: unknown): Promise<AgentAnswer> =>
  run(payload, context, ({ deps, viewed }) => agentCart(deps, viewed));

export const explainTicket = (payload: unknown, context: unknown): Promise<AgentAnswer> =>
  run(payload, context, ({ deps, viewed }) => {
    const ticket = keyText.safeParse(readInputs(payload).ticketKey);
    return ticket.success ? agentExplain(deps, viewed, ticket.data) : Promise.resolve({ error: 'Give a ticket key, such as TD-133.' });
  });

export const findMatches = (payload: unknown, context: unknown): Promise<AgentAnswer> =>
  run(payload, context, ({ deps, viewed }) => {
    const ticket = keyText.safeParse(readInputs(payload).ticketKey);
    return ticket.success ? agentFindMatches(deps, viewed, ticket.data) : Promise.resolve({ error: 'Give a ticket key, such as TD-133.' });
  });

export const prepareDecisions = (payload: unknown, context: unknown): Promise<AgentAnswer> =>
  run(payload, context, ({ deps, viewed }) => {
    const decisions = z.string().max(2000).safeParse(readInputs(payload).decisions);
    return decisions.success ? agentPrepare(deps, viewed, decisions.data) : Promise.resolve({ error: 'Give decisions such as TD-131=weed.' });
  });

export const applyDecisions = async (payload: unknown, context: unknown): Promise<AgentAnswer> => {
  const call = invocation(payload, context, undefined);
  if (!isInvocation(call)) {
    return call;
  }
  const previewId = z.uuid().safeParse(readInputs(payload).previewId);
  if (!previewId.success) {
    console.info('agent apply refused', { outcome: 'not-a-uuid' });
  }
  return previewId.success ? agentApply(call.deps, previewId.data) : { error: 'That preview is unknown. Call prepare-decisions again.' };
};

export const getHistory = (payload: unknown, context: unknown): Promise<AgentAnswer> =>
  run(payload, context, ({ deps, viewed }) => agentHistory(deps, viewed));
