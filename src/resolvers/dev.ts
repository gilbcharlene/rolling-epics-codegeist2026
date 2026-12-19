import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { z } from 'zod';
import { defaultNamingPattern, isoOfDay, periodIndexOf, periodLabel, periodRange } from '../core/period';
import { hasMilestone, startSeries, type RollingConfig } from '../core/record';
import { toIssueKey, type Day, type PositiveInt } from '../core/types';
import { todayIn } from '../shell/rollover';
import { KvsStore } from '../shell/store';
import { canUseDemoTools, isDevelopmentEnvironment } from './demo';

const queue = new Queue({ key: 'rollover' });

export const contextSchema = z.object({
  environmentType: z.string().optional(),
  siteUrl: z.string().optional(),
  timezone: z.string().optional(),
  extension: z.object({ issue: z.object({ key: z.string() }) }),
});

type DevContext = z.infer<typeof contextSchema>;

const epicSchema = z.object({
  fields: z.object({ summary: z.string(), reporter: z.object({ accountId: z.string() }).nullish() }),
});

const stageSchema = z.object({ stage: z.enum(['end', 'close']) });

export const isDevelopment = (context: DevContext): boolean => isDevelopmentEnvironment(context.environmentType);

const epicKeyOf = (context: DevContext) => {
  const key = toIssueKey(context.extension.issue.key);
  if (key === null) {
    throw new Error('Not an issue key');
  }
  return key;
};

export const devStatus = async (context: DevContext) => {
  if (!(await canUseDemoTools(context.environmentType))) {
    return { dev: false, rolling: false, periods: [], failure: null };
  }
  const store = new KvsStore();
  const id = await store.seriesForEpic(epicKeyOf(context));
  const series = id === null ? null : await store.load(id);
  if (series === null) {
    return { dev: isDevelopment(context), rolling: false, periods: [], failure: null };
  }
  const { cadence } = series.record.config.series;
  return {
    dev: isDevelopment(context),
    rolling: true,
    failure: series.failure?.code ?? null,
    periods: series.record.periods.map((period) => ({
      epic: period.epic,
      label: periodLabel(cadence, period.period),
      milestones: period.milestones.join(', '),
      cart: period.cart === null ? null : period.cart.items.length,
      weeds: period.cart === null ? null : period.cart.items.filter((item) => item.recommended.kind === 'weed').length,
      agentReasons: period.cart === null ? null : period.cart.items.flatMap((item) => item.reasons).filter((signal) => signal.source === 'agent').length,
    })),
  };
};

export const devMakeRolling = async (context: DevContext) => {
  if (!isDevelopment(context)) {
    return { ok: false };
  }
  const epic = epicKeyOf(context);
  const store = new KvsStore();
  if ((await store.seriesForEpic(epic)) !== null) {
    return { ok: true };
  }
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${epic}?fields=summary,reporter`);
  const fields = epicSchema.parse(await response.json()).fields;
  const timeZone = context.timezone ?? 'UTC';
  const cadence = { kind: 'quarterly' } as const;
  const today = todayIn(timeZone, Date.now());
  const config: RollingConfig = {
    series: { cadence, first: periodIndexOf(cadence, today), ends: { kind: 'never' } },
    baseName: fields.summary,
    pattern: defaultNamingPattern,
    reviewDays: 14 as PositiveInt,
    closeStatus: null,
    ahead: 0,
    stopped: false,
    reporter: fields.reporter?.accountId ?? '',
    overrides: {},
  };
  await store.save({ id: epic, timeZone, siteUrl: context.siteUrl ?? '', record: startSeries(config, epic), failure: null });
  await store.indexEpic(epic, epic);
  return { ok: true };
};

export const devRollOverNow = async (context: DevContext, payload: unknown) => {
  if (!(await canUseDemoTools(context.environmentType))) {
    return { ok: false };
  }
  const { stage } = stageSchema.parse(payload);
  const store = new KvsStore();
  const id = await store.seriesForEpic(epicKeyOf(context));
  const series = id === null ? null : await store.load(id);
  const open = series?.record.periods.find((period) => !hasMilestone(period, 'closed'));
  if (series === null || open === undefined) {
    return { ok: false };
  }
  const end = periodRange(series.record.config.series.cadence, open.period).end;
  const today = (stage === 'end' ? end : end + series.record.config.reviewDays) as Day;
  await queue.push({ body: { seriesId: series.id, today: isoOfDay(today), demo: true } });
  return { ok: true, today: isoOfDay(today) };
};
