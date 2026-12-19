import type { AdfDoc } from '../../src/core/adf';
import type { MatchCandidate } from '../../src/core/matches';
import { isoOfDay } from '../../src/core/period';
import type { Child } from '../../src/core/record';
import { toIssueKey, type IssueKey, type Ticket } from '../../src/core/types';
import type { KeyValue } from '../../src/shell/store';
import { JiraRequestError, type ClosePreference, type CloseResult, type EpicInfo, type IssueLinkKind, type IssueTypeRef, type JiraPort, type LlmPort, type NewIssue, type SeedPort } from '../../src/shell/ports';
import { adfText, projectKeyOf } from '../../src/shell/mapping';
import { child } from '../core/fixtures';

export const memoryKeyValue = (): KeyValue & { readonly data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: (key) => Promise.resolve(structuredClone(data.get(key))),
    set: (key, value) => {
      data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    delete: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
    keysWithPrefix: (prefix) => Promise.resolve([...data.keys()].filter((key) => key.startsWith(prefix))),
  };
};

export type FakeIssue = { ticket: Ticket; parent: IssueKey | null; summary: string };

export class FakeJira implements JiraPort, SeedPort {
  types: readonly IssueTypeRef[] = ['Epic', 'Story', 'Task', 'Bug', 'Sub-task'].map((name, index) => ({ id: String(10000 + index), name, subtask: name === 'Sub-task' }));
  readonly issuesByKey = new Map<IssueKey, FakeIssue>();
  readonly comments: { issue: IssueKey; body: AdfDoc }[] = [];
  readonly links: { kind: IssueLinkKind; from: IssueKey; to: IssueKey }[] = [];
  readonly created: IssueKey[] = [];
  readonly noDoneTransition = new Set<IssueKey>();
  failNext: { readonly method: keyof JiraPort; readonly status: number } | null = null;
  private next = 900;

  add(ticket: Ticket, parent: IssueKey | null): void {
    this.issuesByKey.set(ticket.key, { ticket, parent, summary: ticket.summary });
  }

  private guard(method: keyof JiraPort): void {
    if (this.failNext?.method === method) {
      const { status } = this.failNext;
      this.failNext = null;
      throw new JiraRequestError(status, method);
    }
  }

  private issue(key: IssueKey): FakeIssue {
    const found = this.issuesByKey.get(key);
    if (found === undefined) {
      throw new JiraRequestError(404, 'issue');
    }
    return found;
  }

  children(epics: readonly IssueKey[]): Promise<readonly Child[]> {
    this.guard('children');
    const wanted = new Set(epics);
    return Promise.resolve(
      [...this.issuesByKey.values()].flatMap((each) =>
        each.parent !== null && wanted.has(each.parent) ? [{ ...each.ticket, parent: each.parent }] : [],
      ),
    );
  }

  issues(keys: readonly IssueKey[]): Promise<readonly Ticket[]> {
    this.guard('issues');
    return Promise.resolve(keys.flatMap((key) => {
      const found = this.issuesByKey.get(key);
      return found === undefined ? [] : [found.ticket];
    }));
  }

  findEpic(_project: string, summary: string): Promise<IssueKey | null> {
    this.guard('findEpic');
    return Promise.resolve(this.created.find((key) => this.issuesByKey.get(key)?.summary === summary) ?? null);
  }

  createEpicFrom(from: IssueKey, summary: string): Promise<IssueKey> {
    this.guard('createEpicFrom');
    const source = this.issue(from);
    this.next += 1;
    const key = toIssueKey(`TD-${String(this.next)}`);
    if (key === null) {
      throw new Error('bad key');
    }
    this.add({ ...source.ticket, key, summary, bucket: 'not-started' }, null);
    this.created.push(key);
    return Promise.resolve(key);
  }

  issueTypes(): Promise<readonly IssueTypeRef[]> {
    return Promise.resolve(this.types);
  }

  createIssues(issues: readonly NewIssue[]): Promise<readonly IssueKey[]> {
    return Promise.resolve(
      issues.map((issue) => {
        this.next += 1;
        const key = toIssueKey(`${issue.project}-${String(this.next)}`);
        if (key === null) {
          throw new Error('bad key');
        }
        const type = this.types.find((each) => each.id === issue.typeId)?.name ?? 'Task';
        this.add(
          child({ key, summary: issue.summary, issueType: type, description: issue.description === null ? '' : adfText(issue.description), lowestPriority: issue.priority === 'Lowest', estimate: null, watchers: 1, links: [] }),
          issue.parent,
        );
        this.created.push(key);
        return key;
      }),
    );
  }

  start(issue: IssueKey): Promise<void> {
    const found = this.issue(issue);
    found.ticket = { ...found.ticket, bucket: 'in-progress' };
    return Promise.resolve();
  }

  link(kind: IssueLinkKind, from: IssueKey, to: IssueKey): Promise<void> {
    this.guard('link');
    this.links.push({ kind, from, to });
    for (const [side, other] of [[from, to], [to, from]] as const) {
      const found = this.issuesByKey.get(side);
      if (found !== undefined) {
        found.ticket = {
          ...found.ticket,
          links: [...found.ticket.links, other],
          duplicates: kind === 'duplicate' ? [...found.ticket.duplicates, other] : found.ticket.duplicates,
        };
      }
    }
    return Promise.resolve();
  }

  comment(issue: IssueKey, body: AdfDoc): Promise<void> {
    this.guard('comment');
    this.comments.push({ issue, body });
    return Promise.resolve();
  }

  addLabel(issue: IssueKey, label: string): Promise<void> {
    this.guard('addLabel');
    const found = this.issue(issue);
    found.ticket = { ...found.ticket, labels: [...found.ticket.labels, label] };
    return Promise.resolve();
  }

  setParent(issue: IssueKey, parent: IssueKey): Promise<void> {
    this.guard('setParent');
    this.issue(issue).parent = parent;
    return Promise.resolve();
  }

  readonly closedWith: { issue: IssueKey; prefer: ClosePreference }[] = [];

  readonly renamed: { issue: IssueKey; summary: string }[] = [];

  epicInfo(issue: IssueKey): Promise<EpicInfo> {
    this.guard('epicInfo');
    const found = this.issue(issue);
    return Promise.resolve({ summary: found.summary, reporter: found.ticket.reporter.accountId });
  }

  rename(issue: IssueKey, summary: string): Promise<void> {
    this.guard('rename');
    this.issue(issue).summary = summary;
    this.renamed.push({ issue, summary });
    return Promise.resolve();
  }

  doneStatuses(): Promise<readonly string[]> {
    return Promise.resolve(['Done', "Won't Do"]);
  }

  readonly readOnly = new Set<IssueKey>();

  canEdit(issue: IssueKey): Promise<boolean> {
    this.guard('canEdit');
    return Promise.resolve(!this.readOnly.has(issue));
  }

  readonly hidden = new Set<IssueKey>();

  statuses(keys: readonly IssueKey[]): Promise<ReadonlyMap<IssueKey, string>> {
    this.guard('statuses');
    return Promise.resolve(
      new Map(
        keys.flatMap((key): [IssueKey, string][] => {
          const found = this.issuesByKey.get(key);
          if (found === undefined || this.hidden.has(key)) {
            return [];
          }
          return [[key, found.ticket.bucket === 'done' ? 'Done' : found.ticket.bucket === 'in-progress' ? 'In Progress' : 'To Do']];
        }),
      ),
    );
  }

  readonly searchedJql: string[] = [];

  searchRelated(jql: string, maxResults: number): Promise<readonly MatchCandidate[]> {
    this.guard('searchRelated');
    this.searchedJql.push(jql);
    const excludeMatch = /key != ([A-Z][A-Z0-9_]*-[1-9][0-9]*)/.exec(jql);
    const excluded = excludeMatch?.[1];
    const terms = [...jql.matchAll(/summary ~ "([^"]+)"/g)].map((match) => (match[1] ?? '').toLowerCase());
    const keyListMatch = /key in \(([^)]+)\)/.exec(jql);
    const wantedKeys = keyListMatch?.[1] === undefined ? null : new Set(keyListMatch[1].split(',').map((each) => each.trim()));
    const matches: MatchCandidate[] = [];
    for (const found of this.issuesByKey.values()) {
      const { ticket, parent, summary } = found;
      if (this.hidden.has(ticket.key) || ticket.key === excluded) {
        continue;
      }
      const keyHit = wantedKeys !== null && wantedKeys.has(ticket.key);
      const summaryHit = terms.some((term) => summary.toLowerCase().includes(term));
      if (!keyHit && !summaryHit) {
        continue;
      }
      matches.push({
        key: ticket.key,
        project: projectKeyOf(ticket.key),
        summary,
        status: ticket.bucket === 'done' ? 'Done' : ticket.bucket === 'in-progress' ? 'In Progress' : 'To Do',
        statusCategory: ticket.bucket,
        issueType: ticket.issueType,
        updated: `${isoOfDay(ticket.updated)}T00:00:00.000Z`,
        parent,
      });
    }
    return Promise.resolve(matches.slice(0, maxResults));
  }

  reopen(issue: IssueKey): Promise<'reopened' | 'not-done' | 'no-transition'> {
    this.guard('reopen');
    const found = this.issue(issue);
    if (found.ticket.bucket !== 'done') {
      return Promise.resolve('not-done');
    }
    found.ticket = { ...found.ticket, bucket: 'not-started' };
    return Promise.resolve('reopened');
  }

  readonly panels = new Set<IssueKey>();

  showPanel(issue: IssueKey): Promise<'added' | 'already-set'> {
    this.guard('showPanel');
    this.issue(issue);
    if (this.panels.has(issue)) {
      return Promise.resolve('already-set');
    }
    this.panels.add(issue);
    return Promise.resolve('added');
  }

  removeLabel(issue: IssueKey, label: string): Promise<void> {
    this.guard('removeLabel');
    const found = this.issue(issue);
    found.ticket = { ...found.ticket, labels: found.ticket.labels.filter((each) => each !== label) };
    return Promise.resolve();
  }

  close(issue: IssueKey, prefer: ClosePreference): Promise<CloseResult> {
    this.closedWith.push({ issue, prefer });
    this.guard('close');
    const found = this.issue(issue);
    if (found.ticket.bucket === 'done') {
      return Promise.resolve('already-done');
    }
    if (this.noDoneTransition.has(issue)) {
      return Promise.resolve('no-transition');
    }
    found.ticket = { ...found.ticket, bucket: 'done' };
    return Promise.resolve('closed');
  }
}

export const fixedLlm = (reply: string | Error): LlmPort & { readonly calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    complete: (prompt) => {
      calls.push(prompt.user);
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
    },
  };
};
