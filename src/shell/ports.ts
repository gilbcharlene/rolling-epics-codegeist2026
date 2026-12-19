import type { AdfDoc } from '../core/adf';
import type { Prompt } from '../core/prompt';
import type { Cart } from '../core/cart';
import type { MatchCandidate } from '../core/matches';
import type { Child, SeriesRecord } from '../core/record';
import type { DecisionPair } from '../core/agent';
import type { StoredReport } from '../core/history';
import type { DemoAges } from '../core/seed';
import type { IssueKey, PeriodIndex, Ticket } from '../core/types';

export type ClosePreference = { readonly kind: 'wont-do' } | { readonly kind: 'status'; readonly name: string | null };

export type EpicInfo = { readonly summary: string; readonly reporter: string | null };

export type CloseResult = 'closed' | 'already-done' | 'no-transition';

export type IssueLinkKind = 'relates' | 'duplicate';

export type IssueTypeRef = { readonly id: string; readonly name: string; readonly subtask: boolean };

export type NewIssue = {
  readonly project: string;
  readonly typeId: string;
  readonly summary: string;
  readonly description: AdfDoc | null;
  readonly priority: string | null;
  readonly parent: IssueKey | null;
};

export interface SeedPort {
  issueTypes(project: string): Promise<readonly IssueTypeRef[]>;
  createIssues(issues: readonly NewIssue[]): Promise<readonly IssueKey[]>;
  start(issue: IssueKey): Promise<void>;
}

export type StoredPreview = {
  readonly id: string;
  readonly accountId: string;
  readonly epic: IssueKey;
  readonly pairs: readonly DecisionPair[];
  readonly expiresAt: number;
  readonly progress: PreviewProgress;
};

export type PreviewProgress = { readonly kind: 'ready' } | { readonly kind: 'applying' } | { readonly kind: 'applied'; readonly count: number };

export interface JiraPort {
  children(epics: readonly IssueKey[], timeZone: string): Promise<readonly Child[]>;
  issues(keys: readonly IssueKey[], timeZone: string): Promise<readonly Ticket[]>;
  findEpic(project: string, summary: string): Promise<IssueKey | null>;
  createEpicFrom(from: IssueKey, summary: string): Promise<IssueKey>;
  link(kind: IssueLinkKind, from: IssueKey, to: IssueKey): Promise<void>;
  comment(issue: IssueKey, body: AdfDoc): Promise<void>;
  addLabel(issue: IssueKey, label: string): Promise<void>;
  setParent(issue: IssueKey, parent: IssueKey): Promise<void>;
  close(issue: IssueKey, prefer: ClosePreference): Promise<CloseResult>;
  epicInfo(issue: IssueKey): Promise<EpicInfo>;
  rename(issue: IssueKey, summary: string): Promise<void>;
  doneStatuses(issue: IssueKey): Promise<readonly string[]>;
  canEdit(issue: IssueKey): Promise<boolean>;
  statuses(keys: readonly IssueKey[]): Promise<ReadonlyMap<IssueKey, string>>;
  searchRelated(jql: string, maxResults: number): Promise<readonly MatchCandidate[]>;
  reopen(issue: IssueKey): Promise<'reopened' | 'not-done' | 'no-transition'>;
  removeLabel(issue: IssueKey, label: string): Promise<void>;
  showPanel(issue: IssueKey): Promise<'added' | 'already-set'>;
}

export type FailureNotice = { readonly code: string; readonly on: string };

export type StoredSeries = {
  readonly id: string;
  readonly timeZone: string;
  readonly siteUrl: string;
  readonly record: SeriesRecord;
  readonly failure: FailureNotice | null;
};

export interface StorePort {
  seriesIds(): Promise<readonly string[]>;
  load(id: string): Promise<StoredSeries | null>;
  save(series: StoredSeries): Promise<void>;
  saveCart(id: string, cart: Cart): Promise<void>;
  saveReport(id: string, stored: StoredReport): Promise<void>;
  savePreview(preview: StoredPreview): Promise<void>;
  saveDemoAges(ages: DemoAges): Promise<void>;
  demoAges(): Promise<DemoAges>;
  preview(id: string): Promise<StoredPreview | null>;
  deletePreview(id: string): Promise<void>;
  loadReport(id: string, period: PeriodIndex): Promise<StoredReport | null>;
  seriesForEpic(epic: IssueKey): Promise<string | null>;
  indexEpic(epic: IssueKey, id: string): Promise<void>;
  journal(id: string): Promise<ReadonlySet<string>>;
  addToJournal(id: string, entry: string): Promise<void>;
  clearJournal(id: string): Promise<void>;
}

export interface LlmPort {
  complete(prompt: Prompt): Promise<string>;
}

export class RateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('Jira rate limit');
    this.name = 'RateLimitedError';
  }
}

export class JiraRequestError extends Error {
  constructor(
    readonly status: number,
    readonly operation: string,
  ) {
    super(`Jira ${operation} failed with ${String(status)}`);
    this.name = 'JiraRequestError';
  }
}
