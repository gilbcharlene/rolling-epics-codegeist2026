import { z } from 'zod';
import { toIssueKey, toPeriodIndex } from '../core/types';
import { restorePayloadSchema, type HistoryResponse, type ProjectSeriesView, type RestoreResultView } from '../shared/views';
import { projectSeries, restoreTicket, seriesDetail, seriesInProject } from '../shell/history';
import { ForgeJira, userRequester } from '../shell/jira';
import type { StoredSeries } from '../shell/ports';
import { KvsStore } from '../shell/store';
import { todayIn } from '../shell/rollover';
import { seedBacklog, type SeedResult } from '../shell/seed';
import { locate, messageOf, type UiDeps } from '../shell/ui';
import { canUseDemoTools, isDevelopmentEnvironment } from './demo';

export const historyContextSchema = z.object({
  accountId: z.string(),
  siteUrl: z.string().optional(),
  timezone: z.string().optional(),
  environmentType: z.string().optional(),
  extension: z.object({
    issue: z.object({ key: z.string() }).optional(),
    project: z.object({ key: z.string() }).optional(),
  }),
});

export type HistoryContext = z.infer<typeof historyContextSchema>;

export const isDev = (context: HistoryContext): boolean => isDevelopmentEnvironment(context.environmentType);

export const devSeed = async (context: HistoryContext): Promise<SeedResult> => {
  const project = projectOf(context);
  if (project === null || !(await canUseDemoTools(context.environmentType))) {
    return { kind: 'failed', message: 'Only Jira admins can seed the demo backlog, on a project page.' };
  }
  try {
    return await seedBacklog(new ForgeJira(userRequester), new KvsStore(), project, todayIn(context.timezone ?? 'UTC', Date.now()));
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) };
  }
};

const depsFor = (): UiDeps => ({ jira: new ForgeJira(userRequester), store: new KvsStore(), now: Date.now(), timeZone: 'UTC' });

const projectOf = (context: HistoryContext): string | null => {
  const project = context.extension.project?.key;
  return project === undefined || !/^[A-Z][A-Z0-9_]*$/.test(project) ? null : project;
};

export const getHistory = async (context: HistoryContext): Promise<HistoryResponse> => {
  const epic = toIssueKey(context.extension.issue?.key ?? '');
  const deps = depsFor();
  const located = epic === null ? null : await locate(deps.store, epic);
  if (epic === null || located === null) {
    return { kind: 'not-rolling' };
  }
  const visible = await deps.jira.statuses([epic]);
  return visible.has(epic) ? { kind: 'series', detail: await seriesDetail(deps, located.series) } : { kind: 'not-rolling' };
};

export const getProjectSeries = async (context: HistoryContext): Promise<ProjectSeriesView> => {
  const project = projectOf(context);
  const deps = depsFor();
  if (project === null) {
    return { siteUrl: context.siteUrl ?? '', dev: isDev(context), demo: await canUseDemoTools(context.environmentType), rows: [] };
  }
  const view = await projectSeries(deps, project, context.siteUrl ?? '');
  const visible = new Set<string>((await deps.jira.statuses(view.rows.flatMap((row) => toIssueKey(row.currentEpic) ?? []))).keys());
  return { ...view, dev: isDev(context), demo: await canUseDemoTools(context.environmentType), rows: view.rows.filter((row) => visible.has(row.currentEpic)) };
};

const seriesFor = async (deps: UiDeps, context: HistoryContext, id: string): Promise<StoredSeries | null> => {
  const series = await deps.store.load(id);
  if (series === null) {
    return null;
  }
  const project = projectOf(context);
  const epic = context.extension.issue?.key;
  const related = (project !== null && seriesInProject(series, project)) || series.record.periods.some((period) => period.epic === epic);
  return related ? series : null;
};

export const getSeriesDetail = async (context: HistoryContext, payload: unknown): Promise<HistoryResponse> => {
  const { seriesId } = z.object({ seriesId: z.string().max(40) }).parse(payload);
  const deps = depsFor();
  const series = await seriesFor(deps, context, seriesId);
  return series === null ? { kind: 'not-rolling' } : { kind: 'series', detail: await seriesDetail(deps, series) };
};

export const restore = async (context: HistoryContext, payload: unknown): Promise<RestoreResultView> => {
  const input = restorePayloadSchema.parse(payload);
  const key = toIssueKey(input.key);
  const period = toPeriodIndex(input.period);
  const deps = depsFor();
  const series = await seriesFor(deps, context, input.seriesId);
  if (key === null || period === null || series === null) {
    return { kind: 'failed', message: 'Ticket or series not found.' };
  }
  return restoreTicket(deps, series, period, key, context.accountId);
};
