import { z } from 'zod';
import { dayInZone } from '../core/period';
import type { Child } from '../core/record';
import { bucketOfStatusCategory, toIssueKey, type Day, type IssueKey, type Ticket } from '../core/types';

export type FieldIds = { readonly sprint: string | null; readonly storyPoints: readonly string[] };

export const fieldListSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    schema: z.object({ custom: z.string().optional() }).optional(),
  }),
);

export const fieldIdsOf = (fields: z.infer<typeof fieldListSchema>): FieldIds => ({
  sprint: fields.find((field) => field.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')?.id ?? null,
  storyPoints: [
    ...new Set(
      fields
        .filter((field) => ['story point estimate', 'story points'].includes(field.name.trim().toLowerCase()))
        .map((field) => field.id),
    ),
  ],
});

export const baseFields = [
  'summary',
  'issuetype',
  'status',
  'description',
  'created',
  'updated',
  'priority',
  'votes',
  'watches',
  'labels',
  'issuelinks',
  'reporter',
  'timeoriginalestimate',
  'parent',
] as const;

const linkedSchema = z.object({ key: z.string() });

const duplicateLinkType = /duplicat/i;

const rawIssueSchema = z.object({
  key: z.string(),
  fields: z.looseObject({
    summary: z.string(),
    issuetype: z.object({ name: z.string() }),
    status: z.object({ statusCategory: z.object({ key: z.string() }) }),
    description: z.unknown().optional(),
    created: z.string(),
    updated: z.string(),
    priority: z.object({ name: z.string() }).nullish(),
    votes: z.object({ votes: z.number() }).nullish(),
    watches: z.object({ watchCount: z.number() }).nullish(),
    labels: z.array(z.string()).nullish(),
    issuelinks: z
      .array(z.object({ type: z.object({ name: z.string() }).optional(), inwardIssue: linkedSchema.optional(), outwardIssue: linkedSchema.optional() }))
      .nullish(),
    reporter: z.object({ accountId: z.string(), active: z.boolean().optional() }).nullish(),
    timeoriginalestimate: z.number().nullish(),
    parent: z.object({ key: z.string() }).nullish(),
  }),
});

const sprintValueSchema = z.array(z.object({ state: z.string(), endDate: z.string().optional() }));

export const adfText = (node: unknown): string => {
  if (typeof node !== 'object' || node === null) {
    return '';
  }
  const text = 'text' in node && typeof node.text === 'string' ? node.text : '';
  const content = 'content' in node && Array.isArray(node.content) ? (node.content as readonly unknown[]) : [];
  const type = 'type' in node ? node.type : '';
  const inner = content.map(adfText).join('');
  return `${text}${inner}${type === 'paragraph' || type === 'heading' ? '\n' : ''}`;
};

const dayOfInstant = (value: string, timeZone: string): Day | null => {
  const instant = Date.parse(value);
  return Number.isNaN(instant) ? null : dayInZone(instant, timeZone);
};

const activeSprintEnd = (value: unknown, timeZone: string): Day | null => {
  const parsed = sprintValueSchema.safeParse(value);
  const active = parsed.success ? parsed.data.find((sprint) => sprint.state === 'active') : undefined;
  return active?.endDate === undefined ? null : dayOfInstant(active.endDate, timeZone);
};

const estimateOf = (fields: Readonly<Record<string, unknown>>, ids: FieldIds, seconds: number | null | undefined): number | null => {
  for (const id of ids.storyPoints) {
    const points = fields[id];
    if (typeof points === 'number') {
      return points;
    }
  }
  return seconds ?? null;
};

const keysOf = (values: readonly (string | undefined)[]): readonly IssueKey[] =>
  values.flatMap((value) => {
    const key = value === undefined ? null : toIssueKey(value);
    return key === null ? [] : [key];
  });

export const projectKeyOf = (key: IssueKey): string => key.slice(0, key.lastIndexOf('-'));

export type MappedTicket = { readonly ticket: Ticket; readonly parent: IssueKey | null };

export const toTicket = (raw: unknown, ids: FieldIds, timeZone: string): MappedTicket | null => {
  const parsed = rawIssueSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const { key, fields } = parsed.data;
  const issueKey = toIssueKey(key);
  const bucket = bucketOfStatusCategory(fields.status.statusCategory.key);
  const created = dayOfInstant(fields.created, timeZone);
  const updated = dayOfInstant(fields.updated, timeZone);
  if (issueKey === null || bucket === null || created === null || updated === null) {
    return null;
  }
  const ticket: Ticket = {
    key: issueKey,
    issueType: fields.issuetype.name,
    bucket,
    summary: fields.summary,
    description: adfText(fields.description).trim(),
    estimate: estimateOf(fields, ids, fields.timeoriginalestimate),
    created,
    updated,
    lowestPriority: fields.priority?.name.trim().toLowerCase() === 'lowest',
    sprintEnd: ids.sprint === null ? null : activeSprintEnd(fields[ids.sprint], timeZone),
    votes: fields.votes?.votes ?? 0,
    watchers: fields.watches?.watchCount ?? 0,
    labels: fields.labels ?? [],
    links: keysOf((fields.issuelinks ?? []).map((link) => link.inwardIssue?.key ?? link.outwardIssue?.key)),
    duplicates: keysOf(
      (fields.issuelinks ?? []).filter((link) => duplicateLinkType.test(link.type?.name ?? '')).map((link) => link.inwardIssue?.key ?? link.outwardIssue?.key),
    ),
    reporter: { accountId: fields.reporter?.accountId ?? '', active: fields.reporter?.active ?? true },
  };
  return { ticket, parent: fields.parent === null || fields.parent === undefined ? null : toIssueKey(fields.parent.key) };
};

export const toChild = (mapped: MappedTicket): Child | null =>
  mapped.parent === null ? null : { ...mapped.ticket, parent: mapped.parent };
