import api, { getAppContext, route, type Route } from '@forge/api';
import { z } from 'zod';
import type { AdfDoc } from '../core/adf';
import type { MatchCandidate } from '../core/matches';
import type { Child } from '../core/record';
import { bucketOfStatusCategory, toIssueKey, type IssueKey, type Ticket } from '../core/types';
import { baseFields, fieldIdsOf, fieldListSchema, toChild, toTicket, type FieldIds } from './mapping';
import { JiraRequestError, RateLimitedError, type ClosePreference, type CloseResult, type EpicInfo, type IssueLinkKind, type IssueTypeRef, type JiraPort, type NewIssue, type SeedPort } from './ports';

type Method = 'GET' | 'POST' | 'PUT';
export type JiraResponse = {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
};
export type Requester = (path: Route, init: { method: Method; headers: Record<string, string>; body?: string }) => Promise<JiraResponse>;
type Sleep = (ms: number) => Promise<void>;

const maxAttempts = 4;
const maxChildren = 1000;

const searchPageSchema = z.object({ issues: z.array(z.unknown()), nextPageToken: z.string().optional() });
const createdSchema = z.object({ key: z.string() });
const issueTypesSchema = z.object({ issueTypes: z.array(z.object({ id: z.string(), name: z.string(), subtask: z.boolean() })) });
const epicSourceSchema = z.object({
  fields: z.object({
    project: z.object({ id: z.string() }),
    issuetype: z.object({ id: z.string() }),
    description: z.unknown().optional(),
    assignee: z.object({ accountId: z.string() }).nullish(),
    reporter: z.object({ accountId: z.string() }).nullish(),
    components: z.array(z.object({ id: z.string() })).nullish(),
    labels: z.array(z.string()).nullish(),
    fixVersions: z.array(z.object({ id: z.string() })).nullish(),
  }),
});
const statusSchema = z.object({ fields: z.object({ status: z.object({ statusCategory: z.object({ key: z.string() }) }) }) });
const transitionsSchema = z.object({
  transitions: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      to: z.object({ name: z.string(), statusCategory: z.object({ key: z.string() }) }),
      fields: z
        .record(
          z.string(),
          z.object({
            allowedValues: z.array(z.looseObject({ id: z.string().optional(), name: z.string().optional() })).optional(),
          }),
        )
        .optional(),
    }),
  ),
});

const editPermissionSchema = z.object({
  permissions: z.object({ EDIT_ISSUES: z.object({ havePermission: z.boolean() }) }),
});

const maxEpicsLookup = 500;

const wontDo = /won'?t\s*do/i;

const epicInfoSchema = z.object({
  fields: z.object({ summary: z.string(), reporter: z.object({ accountId: z.string() }).nullish() }),
});

const statusPageSchema = z.object({
  issues: z.array(z.object({ key: z.string(), fields: z.object({ status: z.object({ name: z.string() }) }) })),
  nextPageToken: z.string().optional(),
});

const relatedPageSchema = z.object({
  issues: z.array(
    z.object({
      key: z.string(),
      fields: z.object({
        summary: z.string(),
        project: z.object({ key: z.string() }),
        issuetype: z.object({ name: z.string() }),
        status: z.object({ name: z.string(), statusCategory: z.object({ key: z.string() }) }),
        updated: z.string(),
        parent: z.object({ key: z.string() }).nullish(),
      }),
    }),
  ),
});

const jqlString = (value: string): string => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

export const forgeRequester: Requester = (path, init) => api.asApp().requestJira(path, init);

export const userRequester: Requester = (path, init) => api.asUser().requestJira(path, init);

const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const customisedFlag = 'issue.content.panel.customised.flag';

const forgePanelKey = (): string => {
  const context = getAppContext();
  return `ari:cloud:ecosystem::extension/${context.appAri.appId}/${context.environmentAri.environmentId}/static/rolling-panel`;
};

export class ForgeJira implements JiraPort, SeedPort {
  private fieldIds: Promise<FieldIds> | null = null;

  constructor(
    private readonly request: Requester = forgeRequester,
    private readonly sleep: Sleep = realSleep,
    private readonly panelKey: () => string = forgePanelKey,
  ) {}

  private async call(operation: string, path: Route, method: Method, body?: unknown): Promise<unknown> {
    for (let attempt = 1; ; attempt += 1) {
      const response = await this.request(path, {
        method,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.status === 429 || response.status === 503) {
        const retryAfter = Number(response.headers.get('Retry-After') ?? '') || 2 ** attempt;
        if (attempt >= maxAttempts) {
          throw new RateLimitedError(retryAfter);
        }
        await this.sleep(retryAfter * 1000);
        continue;
      }
      if (!response.ok) {
        throw new JiraRequestError(response.status, operation);
      }
      const text = await response.text();
      return text === '' ? null : (JSON.parse(text) as unknown);
    }
  }

  private fields(): Promise<FieldIds> {
    this.fieldIds ??= this.call('fields', route`/rest/api/3/field`, 'GET').then((raw) => fieldIdsOf(fieldListSchema.parse(raw)));
    return this.fieldIds;
  }

  private async search(jql: string, epic?: IssueKey): Promise<{ readonly raws: readonly unknown[]; readonly ids: FieldIds }> {
    const ids = await this.fields();
    const fields = [...baseFields, ...(ids.sprint === null ? [] : [ids.sprint]), ...ids.storyPoints];
    const raws: unknown[] = [];
    let nextPageToken: string | undefined;
    do {
      const page = searchPageSchema.parse(
        await this.call('search', route`/rest/api/3/search/jql`, 'POST', {
          jql,
          fields,
          maxResults: 100,
          ...(nextPageToken === undefined ? {} : { nextPageToken }),
        }),
      );
      raws.push(...page.issues);
      nextPageToken = page.nextPageToken;
    } while (nextPageToken !== undefined && raws.length < maxChildren);
    if (nextPageToken !== undefined) {
      console.warn('children truncated', { ...(epic === undefined ? {} : { epic }), limit: maxChildren });
    }
    return { raws, ids };
  }

  async children(epics: readonly IssueKey[], timeZone: string): Promise<readonly Child[]> {
    if (epics.length === 0) {
      return [];
    }
    const results = await Promise.all(epics.map((epic) => this.search(`parent = ${epic}`, epic)));
    const seen = new Set<IssueKey>();
    const children: Child[] = [];
    for (const { raws, ids } of results) {
      for (const raw of raws) {
        const mapped = toTicket(raw, ids, timeZone);
        const child = mapped === null ? null : toChild(mapped);
        if (child !== null && !seen.has(child.key)) {
          seen.add(child.key);
          children.push(child);
        }
      }
    }
    return children;
  }

  async issues(keys: readonly IssueKey[], timeZone: string): Promise<readonly Ticket[]> {
    if (keys.length === 0) {
      return [];
    }
    const { raws, ids } = await this.search(`key in (${keys.join(', ')})`);
    return raws.flatMap((raw) => {
      const mapped = toTicket(raw, ids, timeZone);
      return mapped === null ? [] : [mapped.ticket];
    });
  }

  async findEpic(project: string, summary: string): Promise<IssueKey | null> {
    let nextPageToken: string | undefined;
    let scanned = 0;
    do {
      const page = searchPageSchema.parse(
        await this.call('find epic', route`/rest/api/3/search/jql`, 'POST', {
          jql: `project = ${jqlString(project)} AND issuetype = Epic ORDER BY created DESC`,
          fields: ['summary'],
          maxResults: 100,
          ...(nextPageToken === undefined ? {} : { nextPageToken }),
        }),
      );
      const issues = z.array(z.object({ key: z.string(), fields: z.object({ summary: z.string() }) })).parse(page.issues);
      const match = issues.find((issue) => issue.fields.summary === summary);
      if (match !== undefined) {
        return toIssueKey(match.key);
      }
      scanned += issues.length;
      nextPageToken = page.nextPageToken;
    } while (nextPageToken !== undefined && scanned < maxEpicsLookup);
    return null;
  }

  async createEpicFrom(from: IssueKey, summary: string): Promise<IssueKey> {
    const source = epicSourceSchema.parse(
      await this.call(
        'read epic',
        route`/rest/api/3/issue/${from}?fields=project,issuetype,description,assignee,reporter,components,labels,fixVersions`,
        'GET',
      ),
    ).fields;
    const base = {
      project: { id: source.project.id },
      issuetype: { id: source.issuetype.id },
      summary,
      ...(source.description === undefined || source.description === null ? {} : { description: source.description }),
      ...(source.labels && source.labels.length > 0 ? { labels: source.labels } : {}),
    };
    const optional = {
      ...(source.assignee ? { assignee: { accountId: source.assignee.accountId } } : {}),
      ...(source.components && source.components.length > 0 ? { components: source.components.map(({ id }) => ({ id })) } : {}),
      ...(source.fixVersions && source.fixVersions.length > 0 ? { fixVersions: source.fixVersions.map(({ id }) => ({ id })) } : {}),
    };
    const reporter = source.reporter ? { reporter: { accountId: source.reporter.accountId } } : {};
    const attempts = [{ ...base, ...optional, ...reporter }, { ...base, ...optional }, base];
    let created: unknown;
    let lastError: JiraRequestError | undefined;
    for (let index = 0; index < attempts.length; index += 1) {
      const fields = attempts[index];
      try {
        created = await this.call('create epic', route`/rest/api/3/issue`, 'POST', { fields });
        lastError = undefined;
        break;
      } catch (error) {
        if (!(error instanceof JiraRequestError) || error.status !== 400 || index === attempts.length - 1) {
          throw error;
        }
        lastError = error;
      }
    }
    if (lastError !== undefined) {
      throw lastError;
    }
    const key = toIssueKey(createdSchema.parse(created).key);
    if (key === null) {
      throw new JiraRequestError(500, 'create epic');
    }
    return key;
  }

  async link(kind: IssueLinkKind, from: IssueKey, to: IssueKey): Promise<void> {
    await this.call('link', route`/rest/api/3/issueLink`, 'POST', {
      type: { name: kind === 'duplicate' ? 'Duplicate' : 'Relates' },
      inwardIssue: { key: from },
      outwardIssue: { key: to },
    });
  }

  async comment(issue: IssueKey, body: AdfDoc): Promise<void> {
    await this.call('comment', route`/rest/api/3/issue/${issue}/comment`, 'POST', { body });
  }

  async addLabel(issue: IssueKey, label: string): Promise<void> {
    await this.call('label', route`/rest/api/3/issue/${issue}`, 'PUT', { update: { labels: [{ add: label }] } });
  }

  async setParent(issue: IssueKey, parent: IssueKey): Promise<void> {
    await this.call('move', route`/rest/api/3/issue/${issue}`, 'PUT', { fields: { parent: { key: parent } } });
  }

  async doneStatuses(issue: IssueKey): Promise<readonly string[]> {
    const { transitions } = transitionsSchema.parse(
      await this.call('transitions', route`/rest/api/3/issue/${issue}/transitions`, 'GET'),
    );
    return [...new Set(transitions.filter((each) => each.to.statusCategory.key === 'done').map((each) => each.to.name))];
  }

  async canEdit(issue: IssueKey): Promise<boolean> {
    try {
      const raw = await this.call('permissions', route`/rest/api/3/mypermissions?issueKey=${issue}&permissions=EDIT_ISSUES`, 'GET');
      return editPermissionSchema.parse(raw).permissions.EDIT_ISSUES.havePermission;
    } catch (error) {
      if (error instanceof JiraRequestError && (error.status === 403 || error.status === 404)) {
        return false;
      }
      throw error;
    }
  }

  async epicInfo(issue: IssueKey): Promise<EpicInfo> {
    const { fields } = epicInfoSchema.parse(await this.call('read epic', route`/rest/api/3/issue/${issue}?fields=summary,reporter`, 'GET'));
    return { summary: fields.summary, reporter: fields.reporter?.accountId ?? null };
  }

  async showPanel(issue: IssueKey): Promise<'added' | 'already-set'> {
    const key = this.panelKey();
    if (await this.hasProperty(issue, key)) {
      return 'already-set';
    }
    if (!(await this.hasProperty(issue, customisedFlag))) {
      await this.call('show panel', route`/rest/api/3/issue/${issue}/properties/${customisedFlag}`, 'PUT', { createdOn: new Date().toISOString() });
    }
    await this.call('show panel', route`/rest/api/3/issue/${issue}/properties/${encodeURIComponent(key)}`, 'PUT', [
      { added: Date.now(), id: Math.random().toString(16).slice(2, 10), collapsed: false },
    ]);
    return 'added';
  }

  private async hasProperty(issue: IssueKey, key: string): Promise<boolean> {
    try {
      await this.call('panel state', route`/rest/api/3/issue/${issue}/properties/${encodeURIComponent(key)}`, 'GET');
      return true;
    } catch (error) {
      if (error instanceof JiraRequestError && error.status === 404) {
        return false;
      }
      throw error;
    }
  }

  async rename(issue: IssueKey, summary: string): Promise<void> {
    await this.call('rename', route`/rest/api/3/issue/${issue}`, 'PUT', { fields: { summary } });
  }

  async statuses(keys: readonly IssueKey[]): Promise<ReadonlyMap<IssueKey, string>> {
    const chunks: (readonly IssueKey[])[] = [];
    for (let start = 0; start < keys.length; start += 100) {
      chunks.push(keys.slice(start, start + 100));
    }
    const pages = await Promise.all(chunks.map((chunk) => this.statusChunk(chunk)));
    return new Map(pages.flat());
  }

  async searchRelated(jql: string, maxResults: number): Promise<readonly MatchCandidate[]> {
    const page = relatedPageSchema.parse(
      await this.call('search related', route`/rest/api/3/search/jql`, 'POST', {
        jql,
        fields: ['summary', 'project', 'issuetype', 'status', 'updated', 'parent'],
        maxResults,
      }),
    );
    return page.issues.flatMap((issue): readonly MatchCandidate[] => {
      const key = toIssueKey(issue.key);
      const statusCategory = bucketOfStatusCategory(issue.fields.status.statusCategory.key);
      if (key === null || statusCategory === null) {
        return [];
      }
      return [
        {
          key,
          project: issue.fields.project.key,
          summary: issue.fields.summary,
          status: issue.fields.status.name,
          statusCategory,
          issueType: issue.fields.issuetype.name,
          updated: issue.fields.updated,
          parent: issue.fields.parent?.key === undefined ? null : toIssueKey(issue.fields.parent.key),
        },
      ];
    });
  }

  private async statusChunk(keys: readonly IssueKey[]): Promise<readonly (readonly [IssueKey, string])[]> {
    const found: (readonly [IssueKey, string])[] = [];
    let nextPageToken: string | undefined;
    do {
      const page = statusPageSchema.parse(
        await this.call('statuses', route`/rest/api/3/search/jql`, 'POST', {
          jql: `key in (${keys.join(', ')})`,
          fields: ['status'],
          maxResults: 100,
          ...(nextPageToken === undefined ? {} : { nextPageToken }),
        }),
      );
      for (const issue of page.issues) {
        const key = toIssueKey(issue.key);
        if (key !== null) {
          found.push([key, issue.fields.status.name]);
        }
      }
      nextPageToken = page.nextPageToken;
    } while (nextPageToken !== undefined);
    return found;
  }

  async issueTypes(project: string): Promise<readonly IssueTypeRef[]> {
    const raw = issueTypesSchema.parse(await this.call('issue types', route`/rest/api/3/issue/createmeta/${project}/issuetypes`, 'GET'));
    return raw.issueTypes.map((each) => ({ id: each.id, name: each.name, subtask: each.subtask }));
  }

  async createIssues(issues: readonly NewIssue[]): Promise<readonly IssueKey[]> {
    const fieldsOf = (issue: NewIssue, withPriority: boolean) => ({
      project: { key: issue.project },
      issuetype: { id: issue.typeId },
      summary: issue.summary,
      ...(issue.description === null ? {} : { description: issue.description }),
      ...(withPriority && issue.priority !== null ? { priority: { name: issue.priority } } : {}),
      ...(issue.parent === null ? {} : { parent: { key: issue.parent } }),
    });
    const keys: IssueKey[] = [];
    for (const issue of issues) {
      let created: unknown;
      try {
        created = await this.call('create issue', route`/rest/api/3/issue`, 'POST', { fields: fieldsOf(issue, true) });
      } catch (error) {
        if (!(error instanceof JiraRequestError) || error.status !== 400 || issue.priority === null) {
          throw error;
        }
        created = await this.call('create issue', route`/rest/api/3/issue`, 'POST', { fields: fieldsOf(issue, false) });
      }
      const key = toIssueKey(createdSchema.parse(created).key);
      if (key === null) {
        throw new JiraRequestError(500, 'create issue');
      }
      keys.push(key);
    }
    return keys;
  }

  async start(issue: IssueKey): Promise<void> {
    const { transitions } = transitionsSchema.parse(await this.call('transitions', route`/rest/api/3/issue/${issue}/transitions`, 'GET'));
    const start = transitions.find((transition) => transition.to.statusCategory.key === 'indeterminate');
    if (start !== undefined) {
      await this.call('start', route`/rest/api/3/issue/${issue}/transitions`, 'POST', { transition: { id: start.id } });
    }
  }

  async reopen(issue: IssueKey): Promise<'reopened' | 'not-done' | 'no-transition'> {
    const status = statusSchema.parse(await this.call('read status', route`/rest/api/3/issue/${issue}?fields=status`, 'GET'));
    if (status.fields.status.statusCategory.key !== 'done') {
      return 'not-done';
    }
    const { transitions } = transitionsSchema.parse(await this.call('transitions', route`/rest/api/3/issue/${issue}/transitions`, 'GET'));
    const reopen = transitions.find((transition) => transition.to.statusCategory.key === 'new') ?? transitions.find((transition) => transition.to.statusCategory.key === 'indeterminate');
    if (reopen === undefined) {
      return 'no-transition';
    }
    await this.call('reopen', route`/rest/api/3/issue/${issue}/transitions`, 'POST', { transition: { id: reopen.id } });
    return 'reopened';
  }

  async removeLabel(issue: IssueKey, label: string): Promise<void> {
    await this.call('label', route`/rest/api/3/issue/${issue}`, 'PUT', { update: { labels: [{ remove: label }] } });
  }

  async close(issue: IssueKey, prefer: ClosePreference): Promise<CloseResult> {
    const preferWontDo = prefer.kind === 'wont-do';
    const statusName = prefer.kind === 'status' ? prefer.name : null;
    const status = statusSchema.parse(await this.call('read status', route`/rest/api/3/issue/${issue}?fields=status`, 'GET'));
    if (status.fields.status.statusCategory.key === 'done') {
      return 'already-done';
    }
    const { transitions } = transitionsSchema.parse(
      await this.call('transitions', route`/rest/api/3/issue/${issue}/transitions?expand=transitions.fields`, 'GET'),
    );
    const done = transitions.filter((transition) => transition.to.statusCategory.key === 'done');
    const preferred = preferWontDo
      ? done.find((transition) => wontDo.test(transition.name) || wontDo.test(transition.to.name))
      : done.find((transition) => transition.to.name === statusName);
    const chosen = preferred ?? done[0];
    if (chosen === undefined) {
      return 'no-transition';
    }
    const resolution = preferWontDo
      ? chosen.fields?.['resolution']?.allowedValues?.find(
          (value) => typeof value.id === 'string' && typeof value.name === 'string' && wontDo.test(value.name),
        )
      : undefined;
    await this.call('transition', route`/rest/api/3/issue/${issue}/transitions`, 'POST', {
      transition: { id: chosen.id },
      ...(resolution?.id === undefined ? {} : { fields: { resolution: { id: resolution.id } } }),
    });
    return 'closed';
  }
}
