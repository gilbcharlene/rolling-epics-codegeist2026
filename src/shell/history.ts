import { mustieLetters, mustieNames, type IssueKey, type PeriodIndex } from '../core/types';
import { currentPeriod, endsText, hasEnded, latestPeriod, periodName, periodState, restorePlan, reviewStatus, reviewText, type StoredReport } from '../core/history';
import { formatDay, periodLabel, periodRange } from '../core/period';
import type { PeriodRecord } from '../core/record';
import type { HistoryPeriodView, ProjectSeriesView, ReportView, RestoreResultView, SeriesDetailView, SeriesRowView } from '../shared/views';
import type { StoredSeries } from './ports';
import { todayIn } from './rollover';
import { cadenceText, messageOf, type UiDeps } from './ui';

const reportView = (stored: StoredReport, visible: ReadonlySet<string>): ReportView => {
  const visibleWeeded = stored.report.weeded.filter((line) => visible.has(line.key));
  return {
    label: stored.report.label,
    closedOn: formatDay(stored.report.closedOn),
    finished: stored.report.finished.length,
    rolledOver: stored.report.rolledOver.length,
    weeded: visibleWeeded.map((line) => ({
      key: line.key,
      summary: line.summary,
      reason: mustieNames[line.reason.letter],
      restored: stored.restored.includes(line.key),
    })),
    byReason: mustieLetters
      .map((letter) => ({ letter, count: visibleWeeded.filter((line) => line.reason.letter === letter).length }))
      .filter((each) => each.count > 0)
      .map((each) => ({ name: mustieNames[each.letter], count: each.count })),
    approvers: [...stored.report.approvers],
  };
};

const noteOf = (series: StoredSeries, period: PeriodRecord, now: number): string => {
  const { record } = series;
  const { cadence } = record.config.series;
  switch (periodState(period)) {
    case 'closed':
      return '';
    case 'review': {
      const status = reviewStatus(record, todayIn(series.timeZone, now));
      return status.kind === 'open' ? `In review. The window closes ${status.closesOn}.` : 'In review.';
    }
    case 'current':
      return `Current period. Its Weeding Cart opens ${formatDay(periodRange(cadence, period.period).end)}.`;
  }
};

export const seriesDetail = async (deps: UiDeps, series: StoredSeries): Promise<SeriesDetailView> => {
  const { record } = series;
  const periods: HistoryPeriodView[] = [];
  for (const period of record.periods.toSorted((left, right) => left.period - right.period)) {
    const stored = periodState(period) === 'closed' ? await deps.store.loadReport(series.id, period.period) : null;
    periods.push({
      period: period.period,
      label: periodLabel(record.config.series.cadence, period.period),
      epic: period.epic,
      name: periodName(record, period),
      state: periodState(period),
      note: noteOf(series, period, deps.now),
      report: stored === null ? null : reportView(stored, new Set<string>((await deps.jira.statuses(stored.report.weeded.map((line) => line.key))).keys())),
    });
  }
  return {
    id: series.id,
    name: record.config.baseName,
    cadence: cadenceText(record.config),
    reporter: record.config.reporter,
    ends: endsText(record.config.series.ends),
    review: reviewText(reviewStatus(record, todayIn(series.timeZone, deps.now))),
    siteUrl: series.siteUrl,
    periods,
  };
};

const projectOf = (key: IssueKey): string => key.slice(0, key.lastIndexOf('-'));

export const seriesInProject = (series: StoredSeries, project: string): boolean => {
  const latest = latestPeriod(series.record);
  return latest !== undefined && projectOf(latest.epic) === project;
};

const rowOf = (series: StoredSeries, now: number): SeriesRowView | null => {
  const { record } = series;
  const latest = currentPeriod(record);
  if (latest === undefined) {
    return null;
  }
  const status = reviewStatus(record, todayIn(series.timeZone, now));
  return {
    id: series.id,
    name: record.config.baseName,
    cadence: cadenceText(record.config),
    currentEpic: latest.epic,
    currentName: periodName(record, latest),
    review: reviewText(status),
    needsReview: status.kind === 'open',
    ended: hasEnded(record),
    ends: endsText(record.config.series.ends),
    reporter: record.config.reporter,
  };
};

export const projectSeries = async (deps: UiDeps, project: string, siteUrl: string): Promise<ProjectSeriesView> => {
  const ids = await deps.store.seriesIds();
  const loaded = await Promise.all(ids.map((id) => deps.store.load(id)));
  const rows = loaded.flatMap((series) => {
    const row = series !== null && seriesInProject(series, project) ? rowOf(series, deps.now) : null;
    return row === null ? [] : [row];
  });
  return { siteUrl, dev: false, demo: false, rows: rows.toSorted((left, right) => left.name.localeCompare(right.name)) };
};

export const restoreTicket = async (
  deps: UiDeps,
  series: StoredSeries,
  period: PeriodIndex,
  key: IssueKey,
  approver: string,
): Promise<RestoreResultView> => {
  const stored = await deps.store.loadReport(series.id, period);
  if (stored === null) {
    return { kind: 'failed', message: 'No Weeding Report for that period.' };
  }
  const plan = restorePlan(series.record, stored, key, approver);
  switch (plan.kind) {
    case 'not-weeded':
      return { kind: 'failed', message: `${key} wasn't weeded in ${stored.report.label}.` };
    case 'already-restored':
      return { kind: 'failed', message: `${key} is already restored.` };
    case 'no-open-epic':
      return { kind: 'failed', message: 'The series has no open epic to restore into.' };
    case 'restore':
      break;
  }
  try {
    const reopened = await deps.jira.reopen(key);
    if (reopened === 'no-transition') {
      return { kind: 'failed', message: `${key} has no transition out of Done.` };
    }
    const journalId = `restore:${series.id}:${String(period)}:${key}`;
    await deps.jira.removeLabel(key, plan.label);
    await deps.jira.setParent(key, plan.target);
    const journal = await deps.store.journal(journalId);
    if (!journal.has('comment')) {
      await deps.jira.comment(key, plan.comment);
      await deps.store.addToJournal(journalId, 'comment');
    }
    await deps.store.saveReport(series.id, { ...stored, restored: [...stored.restored, key] });
    await deps.store.clearJournal(journalId);
    return { kind: 'restored', target: plan.targetName };
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) };
  }
};
