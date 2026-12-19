import { z } from 'zod';

const choiceSchema = z.enum(['roll-over', 'stay', 'weed']);
const draftChoiceSchema = z.enum(['roll-over', 'stay', 'weed', 'weed:M', 'weed:U', 'weed:S', 'weed:T', 'weed:I', 'weed:E']);
const letterSchema = z.enum(['M', 'U', 'S', 'T', 'I', 'E']);

export const setupFormSchema = z.object({
  repeats: z.enum(['monthly', 'quarterly', 'half-yearly', 'yearly', 'custom']),
  every: z.string().max(10),
  unit: z.enum(['day', 'week', 'month', 'quarter', 'year']),
  start: z.string().max(10),
  ends: z.enum(['never', 'after', 'on']),
  afterPeriods: z.string().max(10),
  endDate: z.string().max(10),
  reviewDays: z.string().max(10),
  pattern: z.string().max(200),
  ahead: z.enum(['0', '1', '2', '3', '4']).default('0'),
});

export const setupInfoSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rolling'), name: z.string() }),
  z.object({
    kind: z.literal('ready'),
    baseName: z.string(),
    today: z.string(),
    closeStatuses: z.array(z.string()),
  }),
]);

export const makeRollingPayloadSchema = z.object({ form: setupFormSchema, closeStatus: z.string().max(200).nullable() });

export const makeRollingResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rolling'), name: z.string(), firstCart: z.string().nullable(), ahead: z.array(z.string()) }),
  z.object({ kind: z.literal('already-rolling') }),
  z.object({ kind: z.literal('invalid'), problems: z.array(z.string()) }),
  z.object({ kind: z.literal('failed'), message: z.string() }),
]);

export const cartRowSchema = z.object({
  key: z.string(),
  summary: z.string(),
  issueType: z.string(),
  status: z.string(),
  recommended: choiceSchema,
  choices: z.array(choiceSchema),
  options: z.array(draftChoiceSchema),
  applied: choiceSchema.nullable(),
  tags: z.array(z.object({ letter: letterSchema, name: z.string(), byAgent: z.boolean() })),
  why: z.string(),
  history: z.string(),
});

export const chainLinkSchema = z.object({ epic: z.string(), label: z.string(), current: z.boolean() });

export const panelViewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('not-rolling') }),
  z.object({
    kind: z.literal('rolling'),
    siteUrl: z.string(),
    cadence: z.string(),
    chain: z.array(chainLinkSchema),
    failure: z.string().nullable(),
    closed: z.boolean(),
    nextCartOn: z.string().nullable(),
    cart: z
      .object({
        rows: z.array(cartRowSchema),
        closesOn: z.string(),
        daysLeft: z.number(),
        next: z.string().nullable(),
      })
      .nullable(),
  }),
]);

export const panelResponseSchema = z.object({ dev: z.boolean(), demo: z.boolean(), view: panelViewSchema });

export const applyPayloadSchema = z.object({
  choices: z.array(z.object({ key: z.string().max(40), choice: draftChoiceSchema })).min(1).max(10),
});

export const applyResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('applied'), count: z.number() }),
  z.object({ kind: z.literal('rejected'), problems: z.array(z.object({ key: z.string(), problem: z.string() })) }),
  z.object({ kind: z.literal('failed'), message: z.string() }),
]);

export type SetupInfo = z.infer<typeof setupInfoSchema>;
export type MakeRollingResult = z.infer<typeof makeRollingResultSchema>;
export type CartRowView = z.infer<typeof cartRowSchema>;
export type PanelView = z.infer<typeof panelViewSchema>;
export type ApplyResultView = z.infer<typeof applyResultSchema>;
export type ChoiceView = z.infer<typeof choiceSchema>;

export const reportViewSchema = z.object({
  label: z.string(),
  closedOn: z.string(),
  finished: z.number(),
  rolledOver: z.number(),
  weeded: z.array(z.object({ key: z.string(), summary: z.string(), reason: z.string(), restored: z.boolean() })),
  byReason: z.array(z.object({ name: z.string(), count: z.number() })),
  approvers: z.array(z.string()),
});

export const historyPeriodSchema = z.object({
  period: z.number(),
  label: z.string(),
  epic: z.string(),
  name: z.string(),
  state: z.enum(['closed', 'review', 'current']),
  note: z.string(),
  report: reportViewSchema.nullable(),
});

export const seriesDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  cadence: z.string(),
  reporter: z.string(),
  ends: z.string(),
  review: z.string(),
  siteUrl: z.string(),
  periods: z.array(historyPeriodSchema),
});

export const seriesRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  cadence: z.string(),
  currentEpic: z.string(),
  currentName: z.string(),
  review: z.string(),
  needsReview: z.boolean(),
  ended: z.boolean(),
  ends: z.string(),
  reporter: z.string(),
});

export const projectSeriesSchema = z.object({ siteUrl: z.string(), dev: z.boolean(), demo: z.boolean(), rows: z.array(seriesRowSchema) });

export const seedResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('seeded'), epic: z.string(), count: z.number() }),
  z.object({ kind: z.literal('failed'), message: z.string() }),
]);

export const historyResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('not-rolling') }),
  z.object({ kind: z.literal('series'), detail: seriesDetailSchema }),
]);

export const restorePayloadSchema = z.object({ seriesId: z.string().max(40), period: z.number().int(), key: z.string().max(40) });

export const restoreResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('restored'), target: z.string() }),
  z.object({ kind: z.literal('failed'), message: z.string() }),
]);

export type ReportView = z.infer<typeof reportViewSchema>;
export type HistoryPeriodView = z.infer<typeof historyPeriodSchema>;
export type SeriesDetailView = z.infer<typeof seriesDetailSchema>;
export type SeriesRowView = z.infer<typeof seriesRowSchema>;
export type ProjectSeriesView = z.infer<typeof projectSeriesSchema>;
export type HistoryResponse = z.infer<typeof historyResponseSchema>;
export type SeedResultView = z.infer<typeof seedResultSchema>;
export type RestoreResultView = z.infer<typeof restoreResultSchema>;

export const evalCaseResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  checks: z.array(z.string()),
  passed: z.boolean(),
  failures: z.array(z.string()),
  tickets: z.array(z.object({ key: z.string(), signals: z.array(z.object({ letter: z.string(), evidence: z.string(), relatedKey: z.string().nullable() })) })),
});

export const evalRunSchema = z.object({
  id: z.string(),
  status: z.enum(['running', 'done']),
  startedAt: z.number(),
  model: z.string(),
  promptVersion: z.string(),
  total: z.number(),
  results: z.array(evalCaseResultSchema),
});

export const evalRunResponseSchema = z.object({ dev: z.boolean(), run: evalRunSchema.nullable(), started: z.boolean().optional() });

export type EvalCaseResultView = z.infer<typeof evalCaseResultSchema>;
export type EvalRunView = z.infer<typeof evalRunSchema>;
export type EvalRunResponse = z.infer<typeof evalRunResponseSchema>;

const eligibilityChoiceSchema = z.object({
  issueType: z.enum(['Bug', 'Story', 'Task', 'Spike']),
  maxAge: z.string().max(10),
  maxUntouched: z.string().max(10),
});

export const settingsFormSchema = z.object({
  ends: z.enum(['never', 'after', 'on']),
  afterPeriods: z.string().max(10),
  endDate: z.string().max(10),
  reviewDays: z.string().max(10),
  pattern: z.string().max(200),
  ahead: z.enum(['0', '1', '2', '3', '4']),
  closeStatus: z.string().max(200).nullable(),
  eligibility: z.array(eligibilityChoiceSchema).max(10),
});

export const settingsViewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('not-rolling') }),
  z.object({
    kind: z.literal('rolling'),
    seriesId: z.string(),
    cadence: z.string(),
    today: z.string(),
    stopped: z.boolean(),
    closeStatuses: z.array(z.string()),
    form: settingsFormSchema,
  }),
]);

export const updateSettingsResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('saved'), aheadIncreased: z.boolean() }),
  z.object({ kind: z.literal('invalid'), problems: z.array(z.string()) }),
  z.object({ kind: z.literal('failed'), message: z.string() }),
]);

export const stopRollingResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('stopped') }),
  z.object({ kind: z.literal('failed'), message: z.string() }),
]);

export type SettingsView = z.infer<typeof settingsViewSchema>;
export type UpdateSettingsResult = z.infer<typeof updateSettingsResultSchema>;
export type StopRollingResult = z.infer<typeof stopRollingResultSchema>;
