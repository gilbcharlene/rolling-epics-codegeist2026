import { judgmentCandidates } from '../core/cart';
import { dayInZone, isoOfDay } from '../core/period';
import { cartInputFor, periodsNeedingCart, planRollover, planStep, type RolloverSnapshot } from '../core/rollover';
import { withDemoAges, type DemoAges } from '../core/seed';
import { simulate } from '../core/simulate';
import type { Day, IssueKey, Signal, Ticket } from '../core/types';
import { executePlan, type ExecuteResult } from './execute';
import { judge } from './llm';
import type { JiraPort, LlmPort, StorePort, StoredSeries } from './ports';

export type RolloverDeps = {
  readonly jira: JiraPort;
  readonly store: StorePort;
  readonly llm: LlmPort;
  readonly now: number;
  readonly demoAges: DemoAges;
  readonly log: (message: string, details: Readonly<Record<string, number | string>>) => void;
};

export type RolloverOutcome =
  | { readonly kind: 'missing' }
  | { readonly kind: 'nothing-due' }
  | { readonly kind: 'ran'; readonly ops: number; readonly result: ExecuteResult['kind'] | 'unfinished' };

const maxSteps = 500;

export const todayIn = (timeZone: string, now: number): Day => dayInZone(now, timeZone) ?? dayInZone(now, 'UTC') ?? (Math.floor(now / 86_400_000) as Day);

const linkedOutside = (children: readonly Ticket[]): readonly IssueKey[] => {
  const inside = new Set(children.map((child) => child.key));
  return [...new Set(children.flatMap((child) => child.links))].filter((key) => !inside.has(key)).slice(0, 200);
};

export const loadSnapshot = async (deps: RolloverDeps, series: StoredSeries, today: Day): Promise<RolloverSnapshot> => {
  const open = series.record.periods.filter((period) => !period.milestones.includes('closed')).map((period) => period.epic);
  const children = withDemoAges(await deps.jira.children(open, series.timeZone), deps.demoAges);
  const related = withDemoAges(await deps.jira.issues(linkedOutside(children), series.timeZone), deps.demoAges);
  return { today, siteUrl: series.siteUrl, record: series.record, children, related, agentSignals: new Map() };
};

const withJudgment = async (deps: RolloverDeps, snapshot: RolloverSnapshot): Promise<RolloverSnapshot> => {
  const signals = new Map<IssueKey, readonly Signal[]>();
  for (const period of periodsNeedingCart(snapshot)) {
    const input = cartInputFor(snapshot, period);
    const candidates = judgmentCandidates(input);
    if (candidates.length === 0) {
      continue;
    }
    const candidateKeys = new Set(candidates.map((ticket) => ticket.key));
    const others = [...input.children, ...input.related].filter((ticket) => !candidateKeys.has(ticket.key));
    const result = await judge(deps.llm, candidates, others);
    deps.log('judgment', { candidates: candidates.length, failedBatches: result.failedBatches, dropped: result.dropped });
    for (const [key, value] of result.signals) {
      signals.set(key, value);
    }
  }
  return { ...snapshot, agentSignals: signals };
};

export const runRollover = async (deps: RolloverDeps, seriesId: string, todayOverride: Day | null): Promise<RolloverOutcome> => {
  const series = await deps.store.load(seriesId);
  if (series === null) {
    return { kind: 'missing' };
  }
  const today = todayOverride ?? todayIn(series.timeZone, deps.now);
  const loaded = await loadSnapshot(deps, series, today);
  if (planStep(loaded).length === 0) {
    return { kind: 'nothing-due' };
  }
  let snapshot = await withJudgment(deps, loaded);
  let current = series;
  let count = 0;
  const execute = { jira: deps.jira, store: deps.store, todayIso: isoOfDay(today), journal: current.id, notice: true };
  for (let step = 0; step < maxSteps; step += 1) {
    const ops = planStep(snapshot);
    if (ops.length === 0) {
      await deps.store.clearJournal(current.id);
      deps.log('rollover', { ops: count, result: 'done' });
      return { kind: 'ran', ops: count, result: 'done' };
    }
    const result = await executePlan(execute, current, ops);
    count += ops.length;
    if (result.kind === 'failed') {
      deps.log('rollover', { ops: count, result: result.code });
      return { kind: 'ran', ops: count, result: 'failed' };
    }
    current = result.series;
    snapshot = { ...simulate(snapshot, ops), record: current.record };
  }
  deps.log('rollover', { ops: count, result: 'unfinished' });
  return { kind: 'ran', ops: count, result: 'unfinished' };
};

export const isDue = (series: StoredSeries, today: Day): boolean =>
  series.record.periods.some((period) => !period.milestones.includes('closed')) &&
  planRollover({ today, siteUrl: '', record: series.record, children: [], related: [], agentSignals: new Map() }).length > 0;
