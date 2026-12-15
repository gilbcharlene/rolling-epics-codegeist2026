import type { AdfDoc } from '../core/adf';
import type { Prompt } from '../core/prompt';
import type { Cart } from '../core/cart';
import type { Child, SeriesRecord } from '../core/record';
import type { DecisionPair } from '../core/agent';
import type { StoredReport } from '../core/history';
import type { IssueKey, PeriodIndex, Ticket } from '../core/types';

export type ClosePreference = { readonly kind: 'wont-do' } | { readonly kind: 'status'; readonly name: string | null };

export type EpicInfo = { readonly summary: string; readonly reporter: string | null };

export type CloseResult = 'closed' | 'already-done' | 'no-transition';

export type IssueLinkKind = 'relates' | 'duplicate';

export type StoredPreview = {
  readonly id: string;
  readonly accountId: string;
  readonly epic: IssueKey;
  readonly pairs: readonly DecisionPair[];
  readonly expiresAt: number;
};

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
  statuses(keys: readonly IssueKey[]): Promise<ReadonlyMap<IssueKey, string>>;
  reopen(issue: IssueKey): Promise<'reopened' | 'not-done' | 'no-transition'>;
  removeLabel(issue: IssueKey, label: string): Promise<void>;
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
  takePreview(id: string): Promise<StoredPreview | null>;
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
