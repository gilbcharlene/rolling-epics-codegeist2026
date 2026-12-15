import { z } from 'zod';

const choiceSchema = z.enum(['roll-over', 'stay', 'weed']);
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
  z.object({ kind: z.literal('rolling'), name: z.string(), firstCart: z.string().nullable() }),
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

export const panelResponseSchema = z.object({ dev: z.boolean(), view: panelViewSchema });

export const applyPayloadSchema = z.object({
  choices: z.array(z.object({ key: z.string().max(40), choice: choiceSchema })).min(1).max(10),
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
