import { defaultNamingPattern, dayOf, periodIndexOf } from '../../src/core/period';
import type { Child, PeriodRecord, SeriesRecord } from '../../src/core/record';
import type { RolloverSnapshot } from '../../src/core/rollover';
import type { Cadence, Day, EndRule, IssueKey, PositiveInt } from '../../src/core/types';

export const quarterly: Cadence = { kind: 'quarterly' };
export const q4 = periodIndexOf(quarterly, dayOf(2026, 11, 1));
export const epicKey = 'TD-200' as IssueKey;
export const reporter = 'reporter-1';
export const key = (value: string): IssueKey => value as IssueKey;

export const child = (overrides: Partial<Child>): Child => ({
  key: key('TD-1'),
  parent: epicKey,
  issueType: 'Story',
  bucket: 'not-started',
  summary: 'Cache search results',
  description: 'Acceptance criteria: results return in under 1 s.',
  estimate: 3,
  created: dayOf(2026, 6, 1),
  updated: dayOf(2026, 12, 1),
  lowestPriority: false,
  sprintEnd: null,
  votes: 0,
  watchers: 2,
  labels: [],
  links: [],
  duplicates: [],
  reporter: { accountId: reporter, active: true },
  ...overrides,
});

export const openPeriod = (overrides: Partial<PeriodRecord> = {}): PeriodRecord => ({
  period: q4,
  epic: epicKey,
  chained: false,
  cart: null,
  decisions: [],
  milestones: [],
  ...overrides,
});

export const seriesRecord = (ends: EndRule = { kind: 'never' }, periods: readonly PeriodRecord[] = [openPeriod()]): SeriesRecord => ({
  config: {
    series: { cadence: quarterly, first: q4, ends },
    baseName: 'Tech Debt',
    pattern: defaultNamingPattern,
    reviewDays: 14 as PositiveInt,
    closeStatus: null,
    ahead: 0,
    stopped: false,
    reporter,
    overrides: {},
  },
  periods,
  rollovers: [],
});

export const snapshot = (today: Day, children: readonly Child[], record: SeriesRecord = seriesRecord()): RolloverSnapshot => ({
  today,
  siteUrl: 'https://example.atlassian.net',
  record,
  children,
  related: [],
  agentSignals: new Map(),
});
