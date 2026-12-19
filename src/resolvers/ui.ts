import { Queue } from '@forge/events';
import { z } from 'zod';
import { toIssueKey, type IssueKey } from '../core/types';
import { applyPayloadSchema, makeRollingPayloadSchema, settingsFormSchema } from '../shared/views';
import { ForgeJira, userRequester } from '../shell/jira';
import { KvsStore } from '../shell/store';
import { canUseDemoTools, isDevelopmentEnvironment } from './demo';
import { applyChoices, locate, makeRolling, panelView, settingsView, setupInfo, stopRolling as stopSeries, updateSettings as saveSettings, type UiDeps } from '../shell/ui';

export const uiContextSchema = z.object({
  accountId: z.string(),
  siteUrl: z.string().optional(),
  timezone: z.string().optional(),
  environmentType: z.string().optional(),
  extension: z.object({ issue: z.object({ key: z.string() }) }),
});

type UiContext = z.infer<typeof uiContextSchema>;

const epicOf = (context: UiContext): IssueKey => {
  const key = toIssueKey(context.extension.issue.key);
  if (key === null) {
    throw new Error('Not an issue key');
  }
  return key;
};

const depsFor = (context: UiContext): UiDeps => ({
  jira: new ForgeJira(userRequester),
  store: new KvsStore(),
  now: Date.now(),
  timeZone: context.timezone ?? 'UTC',
});

export const getSetup = (context: UiContext) => setupInfo(depsFor(context), epicOf(context));

const rolloverQueue = new Queue({ key: 'rollover' });

export const submitSetup = async (context: UiContext, payload: unknown) => {
  const { form, closeStatus } = makeRollingPayloadSchema.parse(payload);
  const epic = epicOf(context);
  const result = await makeRolling(depsFor(context), {
    epic,
    form,
    closeStatus,
    approver: context.accountId,
    siteUrl: context.siteUrl ?? '',
  });
  if (result.kind === 'rolling' && result.ahead.length > 0) {
    await rolloverQueue.push({ body: { seriesId: epic } });
  }
  return result;
};

export const getPanel = async (context: UiContext) => {
  const [demo, view] = await Promise.all([canUseDemoTools(context.environmentType), panelView(depsFor(context), epicOf(context), context.siteUrl ?? '')]);
  return { dev: isDevelopmentEnvironment(context.environmentType), demo, view };
};

export const applyCart = (context: UiContext, payload: unknown) =>
  applyChoices(depsFor(context), epicOf(context), context.accountId, applyPayloadSchema.parse(payload).choices);

export const getSettings = (context: UiContext) => settingsView(depsFor(context), epicOf(context));

export const updateSettings = async (context: UiContext, payload: unknown) => {
  const form = settingsFormSchema.parse(payload);
  const epic = epicOf(context);
  const deps = depsFor(context);
  const result = await saveSettings(deps, epic, form);
  if (result.kind === 'saved' && result.aheadIncreased) {
    const located = await locate(deps.store, epic);
    if (located !== null) {
      await rolloverQueue.push({ body: { seriesId: located.series.id } });
    }
  }
  return result;
};

export const stopRolling = (context: UiContext) => stopSeries(depsFor(context), epicOf(context));
