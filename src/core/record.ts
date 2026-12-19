import type { Report } from './report';
import type { AdfDoc } from './adf';
import type { Cart } from './cart';
import type { FormulaOverrides } from './eligibility';
import type { NamingPattern } from './period';
import type { RolloverHistory } from './recommend';
import type { Day, InProgressDecision, IssueKey, PeriodIndex, PositiveInt, Series, Ticket, WeedReason } from './types';

export type AppliedDecision = {
  readonly key: IssueKey;
  readonly decision: InProgressDecision;
  readonly by: string;
  readonly on: Day;
};

export type Milestone = 'notified' | 'reminded' | 'closed';

export type PeriodRecord = {
  readonly period: PeriodIndex;
  readonly epic: IssueKey;
  readonly chained: boolean;
  readonly cart: Cart | null;
  readonly decisions: readonly AppliedDecision[];
  readonly milestones: readonly Milestone[];
};

export type RolloverCount = RolloverHistory & { readonly key: IssueKey };

export const planAheadChoices = [0, 1, 2, 3, 4] as const;
export type PlanAhead = (typeof planAheadChoices)[number];

export type RollingConfig = {
  readonly series: Series;
  readonly baseName: string;
  readonly pattern: NamingPattern;
  readonly reviewDays: PositiveInt;
  readonly closeStatus: string | null;
  readonly ahead: PlanAhead;
  readonly stopped: boolean;
  readonly reporter: string;
  readonly overrides: FormulaOverrides;
};

export type SeriesRecord = {
  readonly config: RollingConfig;
  readonly periods: readonly PeriodRecord[];
  readonly rollovers: readonly RolloverCount[];
};

export type Child = Ticket & { readonly parent: IssueKey };

export type CommentPurpose = 'decision' | 'notify' | 'remind' | 'report';

export type PlanOp =
  | { readonly kind: 'create-epic'; readonly period: PeriodIndex; readonly from: IssueKey; readonly summary: string }
  | { readonly kind: 'link-epics'; readonly earlier: PeriodIndex; readonly later: PeriodIndex }
  | { readonly kind: 'store-cart'; readonly cart: Cart }
  | { readonly kind: 'comment'; readonly issue: IssueKey; readonly purpose: CommentPurpose; readonly body: AdfDoc }
  | { readonly kind: 'add-label'; readonly issue: IssueKey; readonly label: string }
  | { readonly kind: 'link-issues'; readonly link: 'duplicate' | 'relates'; readonly from: IssueKey; readonly to: IssueKey }
  | { readonly kind: 'move'; readonly issue: IssueKey; readonly from: PeriodIndex; readonly to: PeriodIndex }
  | { readonly kind: 'close-ticket'; readonly issue: IssueKey; readonly reason: WeedReason }
  | { readonly kind: 'close-epic'; readonly period: PeriodIndex }
  | { readonly kind: 'record-decision'; readonly period: PeriodIndex; readonly decision: AppliedDecision }
  | { readonly kind: 'mark'; readonly period: PeriodIndex; readonly milestone: Milestone }
  | { readonly kind: 'store-report'; readonly report: Report };

export const periodRecord = (record: SeriesRecord, period: PeriodIndex): PeriodRecord | undefined =>
  record.periods.find((each) => each.period === period);

export const hasMilestone = (period: PeriodRecord, milestone: Milestone): boolean =>
  period.milestones.includes(milestone);

export const rolloverHistory = (record: SeriesRecord): ReadonlyMap<IssueKey, RolloverHistory> =>
  new Map(record.rollovers.map((each) => [each.key, { count: each.count, last: each.last }]));

export const decisionFor = (period: PeriodRecord, key: IssueKey): AppliedDecision | undefined =>
  period.decisions.find((each) => each.key === key);

export const startSeries = (config: RollingConfig, epic: IssueKey): SeriesRecord => ({
  config,
  periods: [{ period: config.series.first, epic, chained: false, cart: null, decisions: [], milestones: [] }],
  rollovers: [],
});
