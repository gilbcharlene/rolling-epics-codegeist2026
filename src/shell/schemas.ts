import { z } from 'zod';
import type { Cart, CartItem } from '../core/cart';
import type { StoredReport } from '../core/history';
import type { Report } from '../core/report';
import type { Formula, FormulaOverrides, Limit } from '../core/eligibility';
import { toNamingPattern, type NamingPattern } from '../core/period';
import type { Protection } from '../core/protect';
import type { AppliedDecision, Milestone, PeriodRecord, RollingConfig, RolloverCount, SeriesRecord } from '../core/record';
import {
  mustieLetters,
  toDay,
  toIssueKey,
  toPeriodIndex,
  toPositiveInt,
  type Cadence,
  type Day,
  type EndRule,
  type InProgressDecision,
  type IssueKey,
  type NotStartedDecision,
  type PeriodIndex,
  type PositiveInt,
  type Series,
  type Signal,
  type WeedReason,
} from '../core/types';
import type { FailureNotice, StoredPreview, StoredSeries } from './ports';

export const issueKeySchema = z.custom<IssueKey>((value) => typeof value === 'string' && toIssueKey(value) !== null);
export const daySchema = z.custom<Day>((value) => typeof value === 'number' && toDay(value) !== null);
export const periodIndexSchema = z.custom<PeriodIndex>((value) => typeof value === 'number' && toPeriodIndex(value) !== null);
export const positiveIntSchema = z.custom<PositiveInt>((value) => typeof value === 'number' && toPositiveInt(value) !== null);
const namingPatternSchema = z.custom<NamingPattern>((value) => typeof value === 'string' && toNamingPattern(value) !== null);
const letterSchema = z.enum(mustieLetters);
const sourceSchema = z.enum(['rule', 'agent']);

export const signalSchema: z.ZodType<Signal> = z.union([
  z.object({ letter: z.enum(['M', 'U', 'T', 'I']), source: sourceSchema, evidence: z.string() }),
  z.object({ letter: z.literal('S'), source: sourceSchema, evidence: z.string(), by: issueKeySchema }),
  z.object({ letter: z.literal('E'), source: sourceSchema, evidence: z.string(), at: issueKeySchema }),
]);

const rollOverSchema = z.object({ kind: z.literal('roll-over') });
const staySchema = z.object({ kind: z.literal('stay') });
export const weedReasonSchema: z.ZodType<WeedReason> = z.union([
  signalSchema,
  z.object({ letter: z.enum(['M', 'U', 'T', 'I']), source: z.literal('reviewer') }),
  z.object({ letter: z.literal('S'), source: z.literal('reviewer'), by: issueKeySchema }),
  z.object({ letter: z.literal('S'), source: z.literal('reviewer') }),
  z.object({ letter: z.literal('E'), source: z.literal('reviewer'), at: issueKeySchema }),
  z.object({ letter: z.literal('E'), source: z.literal('reviewer') }),
]);

const weedSchema = z.object({ kind: z.literal('weed'), reason: weedReasonSchema });

const notStartedDecisionSchema: z.ZodType<NotStartedDecision> = z.union([rollOverSchema, weedSchema]);
export const decisionSchema: z.ZodType<InProgressDecision> = z.union([rollOverSchema, staySchema, weedSchema]);

const protectionSchema: z.ZodType<Protection> = z.union([
  z.object({ kind: z.literal('keep-label') }),
  z.object({ kind: z.literal('new') }),
  z.object({ kind: z.literal('active-links'), keys: z.tuple([issueKeySchema], issueKeySchema) }),
]);

const itemBase = {
  key: issueKeySchema,
  reasons: z.array(signalSchema),
  protection: protectionSchema.nullable(),
  evidence: z.array(z.string()),
  sprintEnd: daySchema.nullable(),
  summary: z.string(),
  issueType: z.string(),
  reporter: z.string(),
  rolloverCount: z.number().int().nonnegative(),
};

const cartItemSchema: z.ZodType<CartItem> = z.union([
  z.object({ ...itemBase, bucket: z.literal('not-started'), recommended: notStartedDecisionSchema }),
  z.object({ ...itemBase, bucket: z.literal('in-progress'), recommended: decisionSchema }),
]);

const reportLineSchema = z.object({ key: issueKeySchema, summary: z.string() });

const reportSchema: z.ZodType<Report> = z.object({
  period: periodIndexSchema,
  label: z.string(),
  epic: issueKeySchema,
  nextEpicName: z.string().nullable(),
  finished: z.array(reportLineSchema),
  rolledOver: z.array(reportLineSchema),
  leftOpen: z.array(reportLineSchema),
  weeded: z.array(reportLineSchema.extend({ reason: weedReasonSchema })),
  byReason: z.array(z.object({ letter: letterSchema, count: z.number().int().nonnegative() })),
  approvers: z.array(z.string()),
  closedOn: daySchema,
});

export const storedReportSchema: z.ZodType<StoredReport> = z.object({ report: reportSchema, restored: z.array(issueKeySchema) });

const previewChoiceSchema = z.enum(['roll-over', 'stay', 'weed', 'weed:M', 'weed:U', 'weed:S', 'weed:T', 'weed:I', 'weed:E']);

export const storedPreviewSchema: z.ZodType<StoredPreview> = z.object({
  id: z.string(),
  accountId: z.string(),
  epic: issueKeySchema,
  pairs: z.array(
    z.union([
      z.object({ key: z.string(), choice: previewChoiceSchema, target: issueKeySchema }),
      z.object({ key: z.string(), choice: previewChoiceSchema }),
    ]),
  ),
  expiresAt: z.number(),
  progress: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('ready') }),
      z.object({ kind: z.literal('applying') }),
      z.object({ kind: z.literal('applied'), count: z.number().int().nonnegative() }),
    ])
    .default({ kind: 'ready' }),
});

export const cartSchema: z.ZodType<Cart> = z.object({
  period: periodIndexSchema,
  epic: issueKeySchema,
  builtOn: daySchema,
  items: z.array(cartItemSchema),
});

const limitSchema: z.ZodType<Limit> = z.union([
  z.object({ kind: z.literal('skip') }),
  z.object({ kind: z.literal('periods'), periods: positiveIntSchema }),
]);

const formulaSchema: z.ZodType<Formula> = z.object({
  maxAge: limitSchema,
  maxUntouched: limitSchema,
  checks: z.array(letterSchema),
});

const overridesSchema: z.ZodType<FormulaOverrides> = z.record(z.string(), formulaSchema);

const cadenceSchema: z.ZodType<Cadence> = z.union([
  z.object({ kind: z.literal('monthly') }),
  z.object({ kind: z.literal('quarterly') }),
  z.object({ kind: z.literal('half-yearly') }),
  z.object({ kind: z.literal('yearly') }),
  z.object({
    kind: z.literal('custom'),
    every: positiveIntSchema,
    unit: z.enum(['day', 'week', 'month', 'quarter', 'year']),
    start: daySchema,
  }),
]);

const endRuleSchema: z.ZodType<EndRule> = z.union([
  z.object({ kind: z.literal('never') }),
  z.object({ kind: z.literal('after'), periods: positiveIntSchema }),
  z.object({ kind: z.literal('on'), date: daySchema }),
]);

const seriesSchema: z.ZodType<Series> = z.object({ cadence: cadenceSchema, first: periodIndexSchema, ends: endRuleSchema });

const configSchema: z.ZodType<RollingConfig> = z.object({
  series: seriesSchema,
  baseName: z.string(),
  pattern: namingPatternSchema,
  reviewDays: positiveIntSchema,
  closeStatus: z.string().nullable().default(null),
  ahead: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(0),
  stopped: z.boolean().default(false),
  reporter: z.string(),
  overrides: overridesSchema,
});

const appliedDecisionSchema: z.ZodType<AppliedDecision> = z.object({
  key: issueKeySchema,
  decision: decisionSchema,
  by: z.string(),
  on: daySchema,
});

const milestoneSchema: z.ZodType<Milestone> = z.enum(['notified', 'reminded', 'closed']);

export type StoredPeriod = Omit<PeriodRecord, 'cart'> & { readonly hasCart: boolean };

const storedPeriodSchema: z.ZodType<StoredPeriod> = z.object({
  period: periodIndexSchema,
  epic: issueKeySchema,
  chained: z.boolean(),
  hasCart: z.boolean(),
  decisions: z.array(appliedDecisionSchema),
  milestones: z.array(milestoneSchema),
});

const rolloverCountSchema: z.ZodType<RolloverCount> = z.object({
  key: issueKeySchema,
  count: z.number().int().nonnegative(),
  last: periodIndexSchema,
});

const failureSchema: z.ZodType<FailureNotice> = z.object({ code: z.string(), on: z.string() });

export type StoredSeriesMeta = Omit<StoredSeries, 'record'> & {
  readonly config: RollingConfig;
  readonly periods: readonly StoredPeriod[];
  readonly rollovers: readonly RolloverCount[];
};

export const storedSeriesMetaSchema: z.ZodType<StoredSeriesMeta> = z.object({
  id: z.string(),
  timeZone: z.string(),
  siteUrl: z.string(),
  config: configSchema,
  periods: z.array(storedPeriodSchema),
  rollovers: z.array(rolloverCountSchema),
  failure: failureSchema.nullable(),
});

export const seriesFromMeta = (meta: StoredSeriesMeta, carts: ReadonlyMap<PeriodIndex, Cart>): StoredSeries => {
  const record: SeriesRecord = {
    config: meta.config,
    rollovers: meta.rollovers,
    periods: meta.periods.map(({ hasCart, ...period }) => ({
      ...period,
      cart: hasCart ? (carts.get(period.period) ?? null) : null,
    })),
  };
  return { id: meta.id, timeZone: meta.timeZone, siteUrl: meta.siteUrl, record, failure: meta.failure };
};

export const metaFromSeries = (series: StoredSeries): StoredSeriesMeta => ({
  id: series.id,
  timeZone: series.timeZone,
  siteUrl: series.siteUrl,
  failure: series.failure,
  config: series.record.config,
  rollovers: series.record.rollovers,
  periods: series.record.periods.map(({ cart, ...period }) => ({ ...period, hasCart: cart !== null })),
});

export const journalSchema = z.array(z.string());
