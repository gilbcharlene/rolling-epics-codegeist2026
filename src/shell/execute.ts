import { createHash } from 'node:crypto';
import { doc, mention, paragraph, text } from '../core/adf';
import { periodRecord, type PeriodRecord, type PlanOp, type RolloverCount, type SeriesRecord } from '../core/record';
import { assertNever, type IssueKey, type PeriodIndex } from '../core/types';
import { projectKeyOf } from './mapping';
import { showPanelOn } from './panel';
import { JiraRequestError, RateLimitedError, type JiraPort, type StorePort, type StoredSeries } from './ports';

export type ExecuteDeps = {
  readonly jira: JiraPort;
  readonly store: StorePort;
  readonly todayIso: string;
  readonly journal: string;
  readonly notice: boolean;
};

export type ExecuteResult =
  | { readonly kind: 'done'; readonly series: StoredSeries }
  | { readonly kind: 'failed'; readonly series: StoredSeries; readonly code: string };

export const opKey = (op: PlanOp): string => createHash('sha256').update(JSON.stringify(op)).digest('hex').slice(0, 32);

const withPeriod = (record: SeriesRecord, period: PeriodIndex, change: (each: PeriodRecord) => PeriodRecord): SeriesRecord => ({
  ...record,
  periods: record.periods.map((each) => (each.period === period ? change(each) : each)),
});

const counted = (rollovers: readonly RolloverCount[], key: IssueKey, from: PeriodIndex): readonly RolloverCount[] => {
  const current = rollovers.find((each) => each.key === key);
  const next: RolloverCount = { key, count: (current?.count ?? 0) + 1, last: from };
  return current === undefined ? [...rollovers, next] : rollovers.map((each) => (each.key === key ? next : each));
};

const epicOf = (record: SeriesRecord, period: PeriodIndex): IssueKey => {
  const found = periodRecord(record, period);
  if (found === undefined) {
    throw new JiraRequestError(404, `epic for period ${String(period)}`);
  }
  return found.epic;
};

const latestOpenEpic = (record: SeriesRecord): IssueKey | null =>
  record.periods.filter((each) => !each.milestones.includes('closed')).at(0)?.epic ?? record.periods.at(-1)?.epic ?? null;

const noDoneTransition = (reporter: string) =>
  doc(paragraph(mention(reporter), text(" Couldn't close this epic: no transition to a Done status. Close it by hand.")));

const failureNotice = (reporter: string, code: string) =>
  doc(paragraph(mention(reporter), text(` Rolling Epics couldn't finish this rollover (${code}). It retries on the next daily run.`)));

type Step = { readonly series: StoredSeries; readonly journal: Set<string> };

const once = async (deps: ExecuteDeps, step: Step, key: string, action: () => Promise<void>): Promise<void> => {
  if (step.journal.has(key)) {
    return;
  }
  await action();
  step.journal.add(key);
  await deps.store.addToJournal(deps.journal, key);
};

const run = async (deps: ExecuteDeps, step: Step, op: PlanOp): Promise<StoredSeries> => {
  const { jira, store } = deps;
  const { series } = step;
  const record = series.record;
  const save = async (next: SeriesRecord): Promise<StoredSeries> => {
    const updated = { ...series, record: next };
    await store.save(updated);
    return updated;
  };
  switch (op.kind) {
    case 'create-epic': {
      const pending = `pending-create:${String(op.period)}`;
      const adopted = step.journal.has(pending) ? await jira.findEpic(projectKeyOf(op.from), op.summary) : null;
      if (!step.journal.has(pending)) {
        step.journal.add(pending);
        await store.addToJournal(deps.journal, pending);
      }
      const epic = adopted ?? (await jira.createEpicFrom(op.from, op.summary));
      await store.indexEpic(epic, series.id);
      await showPanelOn(jira, epic);
      return save({
        ...record,
        periods: [...record.periods, { period: op.period, epic, chained: false, cart: null, decisions: [], milestones: [] }],
      });
    }
    case 'link-epics':
      await jira.link('relates', epicOf(record, op.earlier), epicOf(record, op.later));
      return save(withPeriod(record, op.earlier, (each) => ({ ...each, chained: true })));
    case 'store-cart':
      await store.saveCart(series.id, op.cart);
      return save(withPeriod(record, op.cart.period, (each) => ({ ...each, cart: op.cart })));
    case 'comment':
      await once(deps, step, opKey(op), () => jira.comment(op.issue, op.body));
      return series;
    case 'add-label':
      await jira.addLabel(op.issue, op.label);
      return series;
    case 'link-issues':
      await jira.link(op.link, op.from, op.to);
      return series;
    case 'move':
      await jira.setParent(op.issue, epicOf(record, op.to));
      return save({ ...record, rollovers: counted(record.rollovers, op.issue, op.from) });
    case 'close-ticket': {
      const result = await jira.close(op.issue, { kind: 'wont-do' });
      if (result === 'no-transition') {
        throw new JiraRequestError(409, 'close ticket');
      }
      return series;
    }
    case 'close-epic': {
      const epic = epicOf(record, op.period);
      const result = await jira.close(epic, { kind: 'status', name: record.config.closeStatus });
      if (result === 'no-transition') {
        await once(deps, step, `no-done:${epic}`, () => jira.comment(epic, noDoneTransition(record.config.reporter)));
      }
      return series;
    }
    case 'record-decision':
      return save(withPeriod(record, op.period, (each) => ({ ...each, decisions: [...each.decisions, op.decision] })));
    case 'store-report':
      await store.saveReport(series.id, { report: op.report, restored: [] });
      return series;
    case 'mark':
      return save(withPeriod(record, op.period, (each) => ({ ...each, milestones: [...each.milestones, op.milestone] })));
    default:
      return assertNever(op);
  }
};

export const executePlan = async (deps: ExecuteDeps, initial: StoredSeries, ops: readonly PlanOp[]): Promise<ExecuteResult> => {
  const step: Step = { series: initial, journal: new Set(await deps.store.journal(deps.journal)) };
  let series = initial;
  for (const op of ops) {
    try {
      series = await run(deps, { ...step, series }, op);
    } catch (error) {
      if (error instanceof RateLimitedError) {
        throw error;
      }
      const code = error instanceof JiraRequestError ? `${error.operation.replaceAll(' ', '-')}-${String(error.status)}` : 'unexpected';
      const failed = { ...series, failure: { code, on: deps.todayIso } };
      await deps.store.save(failed);
      const epic = latestOpenEpic(series.record);
      if (deps.notice && epic !== null) {
        try {
          await once(deps, { ...step, series: failed }, `failure:${code}`, () => deps.jira.comment(epic, failureNotice(series.record.config.reporter, code)));
        } catch (noticeError) {
          if (noticeError instanceof RateLimitedError) {
            throw noticeError;
          }
        }
      }
      return { kind: 'failed', series: failed, code };
    }
  }
  const done = { ...series, failure: null };
  await deps.store.save(done);
  return { kind: 'done', series: done };
};
