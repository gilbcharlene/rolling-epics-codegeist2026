import { planApply, type DecisionRequest } from '../core/apply';
import { cartRow, requestFor, reviewWindow, type DraftChoice } from '../core/cartview';
import { epicName, formatDay, isoOfDay, nextPeriod, periodLabel, periodRange } from '../core/period';
import { hasMilestone, periodRecord, startSeries, type PeriodRecord, type PlanOp, type RollingConfig, type SeriesRecord } from '../core/record';
import { readSettings, settingsFormOf, settingsProblemText, type SettingsForm } from '../core/settings';
import { problemText, readSetup, repeatsOptions, type SetupForm } from '../core/setup';
import type { IssueKey } from '../core/types';
import type { ApplyResultView, MakeRollingResult, PanelView, SettingsView, SetupInfo, StopRollingResult, UpdateSettingsResult } from '../shared/views';
import { executePlan } from './execute';
import { JiraRequestError, RateLimitedError, type JiraPort, type StorePort, type StoredSeries } from './ports';
import { showPanelOn } from './panel';
import { todayIn } from './rollover';

export type UiDeps = {
  readonly jira: JiraPort;
  readonly store: StorePort;
  readonly now: number;
  readonly timeZone: string;
};

type Located = { readonly series: StoredSeries; readonly period: PeriodRecord };

export const locate = async (store: StorePort, epic: IssueKey): Promise<Located | null> => {
  const id = await store.seriesForEpic(epic);
  const series = id === null ? null : await store.load(id);
  const period = series?.record.periods.find((each) => each.epic === epic);
  return series === null || period === undefined ? null : { series, period };
};

const nameOf = (record: SeriesRecord, period: PeriodRecord): string =>
  epicName(record.config.pattern, record.config.baseName, periodLabel(record.config.series.cadence, period.period));

export const cadenceText = (config: RollingConfig): string => {
  const { cadence } = config.series;
  if (cadence.kind !== 'custom') {
    return repeatsOptions.find((option) => option.value === cadence.kind)?.label ?? '';
  }
  return `Every ${String(cadence.every)} ${cadence.unit}${cadence.every === 1 ? '' : 's'}`;
};

export const messageOf = (error: unknown): string => {
  if (error instanceof RateLimitedError) {
    return 'Jira is busy. Try again in a minute.';
  }
  if (error instanceof JiraRequestError) {
    return error.status === 403 || error.status === 404 ? "You don't have permission to change this epic." : `Jira returned an error (${String(error.status)}).`;
  }
  return 'Something went wrong. Try again.';
};

export const setupInfo = async (deps: UiDeps, epic: IssueKey): Promise<SetupInfo> => {
  const located = await locate(deps.store, epic);
  if (located !== null) {
    return { kind: 'rolling', name: nameOf(located.series.record, located.period) };
  }
  const [info, closeStatuses] = await Promise.all([deps.jira.epicInfo(epic), deps.jira.doneStatuses(epic)]);
  return { kind: 'ready', baseName: info.summary, today: isoOfDay(todayIn(deps.timeZone, deps.now)), closeStatuses: [...closeStatuses] };
};

export type MakeRollingInput = {
  readonly epic: IssueKey;
  readonly form: SetupForm;
  readonly closeStatus: string | null;
  readonly approver: string;
  readonly siteUrl: string;
};

export const makeRolling = async (deps: UiDeps, input: MakeRollingInput): Promise<MakeRollingResult> => {
  if ((await deps.store.seriesForEpic(input.epic)) !== null) {
    return { kind: 'already-rolling' };
  }
  const today = todayIn(deps.timeZone, deps.now);
  try {
    const info = await deps.jira.epicInfo(input.epic);
    const setup = readSetup(input.form, info.summary, today);
    if (setup.kind === 'invalid') {
      return { kind: 'invalid', problems: setup.problems.map((problem) => problemText[problem]) };
    }
    if (setup.preview.current !== info.summary) {
      await deps.jira.rename(input.epic, setup.preview.current);
    } else if (!(await deps.jira.canEdit(input.epic))) {
      return { kind: 'failed', message: "You don't have permission to change this epic." };
    }
    const config: RollingConfig = {
      series: setup.series,
      baseName: info.summary,
      pattern: setup.pattern,
      reviewDays: setup.reviewDays,
      closeStatus: input.closeStatus,
      ahead: setup.ahead,
      stopped: false,
      reporter: info.reporter ?? input.approver,
      overrides: {},
    };
    await deps.store.save({ id: input.epic, timeZone: deps.timeZone, siteUrl: input.siteUrl, record: startSeries(config, input.epic), failure: null });
    await deps.store.indexEpic(input.epic, input.epic);
    await showPanelOn(deps.jira, input.epic);
    const end = periodRange(setup.series.cadence, setup.series.first).end;
    return { kind: 'rolling', name: setup.preview.current, firstCart: formatDay(end), ahead: [...setup.preview.ahead] };
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) };
  }
};

const nextOf = (record: SeriesRecord, period: PeriodRecord): PeriodRecord | undefined => {
  const next = nextPeriod(record.config.series, period.period);
  return next === null ? undefined : periodRecord(record, next);
};

export const panelView = async (deps: UiDeps, epic: IssueKey, siteUrl: string): Promise<PanelView> => {
  const located = await locate(deps.store, epic);
  if (located === null) {
    return { kind: 'not-rolling' };
  }
  const { series, period } = located;
  const { record } = series;
  const { cadence } = record.config.series;
  const today = todayIn(series.timeZone, deps.now);
  const closed = hasMilestone(period, 'closed');
  const next = nextOf(record, period);
  const cart = period.cart;
  const rows = cart === null || closed ? [] : cart.items.map((item) => cartRow(period, item));
  const statuses = rows.length === 0 ? new Map<IssueKey, string>() : await deps.jira.statuses(rows.map((row) => row.key));
  const window = reviewWindow(cadence, period, record.config.reviewDays, today);
  return {
    kind: 'rolling',
    siteUrl,
    cadence: cadenceText(record.config),
    chain: record.periods.map((each) => ({ epic: each.epic, label: periodLabel(cadence, each.period), current: each.epic === epic })),
    failure: series.failure?.code ?? null,
    closed,
    nextCartOn: cart === null && !closed ? formatDay(periodRange(cadence, period.period).end) : null,
    cart:
      cart === null || closed
        ? null
        : {
            rows: rows.flatMap((row) => {
              const status = statuses.get(row.key);
              return status === undefined ? [] : [{ ...row, tags: [...row.tags], choices: [...row.choices], options: [...row.options], status }];
            }),
            closesOn: window.closesOn,
            daysLeft: window.daysLeft,
            next: next === undefined ? null : nameOf(record, next),
          },
  };
};

export type ChoiceRequest = { readonly key: string; readonly choice: DraftChoice; readonly target?: IssueKey };

export type ChoicePlan =
  | { readonly kind: 'planned'; readonly series: StoredSeries; readonly ops: readonly PlanOp[]; readonly requests: readonly DecisionRequest[] }
  | { readonly kind: 'rejected'; readonly problems: { key: string; problem: string }[] }
  | { readonly kind: 'failed'; readonly message: string };

export const planChoices = async (deps: UiDeps, epic: IssueKey, approver: string, choices: readonly ChoiceRequest[]): Promise<ChoicePlan> => {
  const located = await locate(deps.store, epic);
  if (located === null || located.period.cart === null) {
    return { kind: 'failed', message: 'This epic has no Weeding Cart.' };
  }
  const { series, period } = located;
  const cart = located.period.cart;
  const requests: DecisionRequest[] = [];
  const problems: { key: string; problem: string }[] = [];
  for (const { key, choice, target } of choices) {
    const item = cart.items.find((each) => each.key === key);
    const request = item === undefined ? null : requestFor(item, choice, target);
    if (request === null) {
      problems.push({ key, problem: item === undefined ? 'not-in-cart' : 'not-allowed' });
    } else {
      requests.push(request);
    }
  }
  if (problems.length > 0) {
    return { kind: 'rejected', problems };
  }
  const { record } = series;
  const next = nextOf(record, period);
  const plan = planApply({
    cadence: record.config.series.cadence,
    period,
    next: next === undefined ? null : { period: next.period, name: nameOf(record, next) },
    approver,
    today: todayIn(series.timeZone, deps.now),
    requests,
  });
  if (plan.kind === 'rejected') {
    return { kind: 'rejected', problems: plan.problems.map((each) => ({ key: each.key, problem: each.problem })) };
  }
  return { kind: 'planned', series, ops: plan.ops, requests };
};

export const runChoicePlan = async (deps: UiDeps, series: StoredSeries, ops: readonly PlanOp[], count: number): Promise<ApplyResultView> => {
  try {
    const result = await executePlan(
      { jira: deps.jira, store: deps.store, todayIso: isoOfDay(todayIn(series.timeZone, deps.now)), journal: `apply:${series.id}`, notice: false },
      series,
      ops,
    );
    if (result.kind === 'failed') {
      return { kind: 'failed', message: `Stopped at an error (${result.code}). Applied decisions are kept. Try again.` };
    }
    await deps.store.clearJournal(`apply:${series.id}`);
    return { kind: 'applied', count };
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) };
  }
};

export const applyChoices = async (deps: UiDeps, epic: IssueKey, approver: string, choices: readonly ChoiceRequest[]): Promise<ApplyResultView> => {
  const plan = await planChoices(deps, epic, approver, choices);
  return plan.kind === 'planned' ? runChoicePlan(deps, plan.series, plan.ops, plan.requests.length) : plan;
};

export const settingsView = async (deps: UiDeps, epic: IssueKey): Promise<SettingsView> => {
  const located = await locate(deps.store, epic);
  if (located === null) {
    return { kind: 'not-rolling' };
  }
  const { series } = located;
  const closeStatuses = await deps.jira.doneStatuses(epic);
  return {
    kind: 'rolling',
    seriesId: series.id,
    cadence: cadenceText(series.record.config),
    today: isoOfDay(todayIn(series.timeZone, deps.now)),
    stopped: series.record.config.stopped,
    closeStatuses: [...closeStatuses],
    form: (({ eligibility, ...rest }) => ({ ...rest, eligibility: [...eligibility] }))(settingsFormOf(series.record.config)),
  };
};

export const updateSettings = async (deps: UiDeps, epic: IssueKey, form: SettingsForm): Promise<UpdateSettingsResult> => {
  const located = await locate(deps.store, epic);
  if (located === null) {
    return { kind: 'failed', message: 'This epic is not rolling.' };
  }
  try {
    if (!(await deps.jira.canEdit(epic))) {
      return { kind: 'failed', message: "You don't have permission to change this epic." };
    }
    const { series } = located;
    const today = todayIn(series.timeZone, deps.now);
    const result = readSettings(form, series.record.config, today);
    if (result.kind === 'invalid') {
      return { kind: 'invalid', problems: result.problems.map((problem) => settingsProblemText[problem]) };
    }
    const previousAhead = series.record.config.ahead;
    const config: RollingConfig = {
      ...series.record.config,
      series: { ...series.record.config.series, ends: result.ends },
      reviewDays: result.reviewDays,
      pattern: result.pattern,
      ahead: result.ahead,
      closeStatus: result.closeStatus,
      overrides: result.overrides,
    };
    await deps.store.save({ ...series, record: { ...series.record, config } });
    return { kind: 'saved', aheadIncreased: !config.stopped && result.ahead > previousAhead };
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) };
  }
};

export const stopRolling = async (deps: UiDeps, epic: IssueKey): Promise<StopRollingResult> => {
  const located = await locate(deps.store, epic);
  if (located === null) {
    return { kind: 'failed', message: 'This epic is not rolling.' };
  }
  try {
    if (!(await deps.jira.canEdit(epic))) {
      return { kind: 'failed', message: "You don't have permission to change this epic." };
    }
    const { series } = located;
    const config: RollingConfig = { ...series.record.config, stopped: true };
    await deps.store.save({ ...series, record: { ...series.record, config } });
    return { kind: 'stopped' };
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) };
  }
};
