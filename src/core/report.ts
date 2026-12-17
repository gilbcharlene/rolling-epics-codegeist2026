import { bullets, doc, link, mention, paragraph, strong, text, type AdfBlock, type AdfDoc, type AdfInline } from './adf';
import { reasonText } from './apply';
import { periodLabel } from './period';
import type { Child, PeriodRecord } from './record';
import { mustieLetters, mustieNames, type Cadence, type Day, type IssueKey, type MustieLetter, type PeriodIndex, type WeedReason } from './types';

export type ReportLine = { readonly key: IssueKey; readonly summary: string };
export type WeededLine = ReportLine & { readonly reason: WeedReason };
export type ReasonCount = { readonly letter: MustieLetter; readonly count: number };

export type Report = {
  readonly period: PeriodIndex;
  readonly label: string;
  readonly epic: IssueKey;
  readonly nextEpicName: string | null;
  readonly finished: readonly ReportLine[];
  readonly rolledOver: readonly ReportLine[];
  readonly leftOpen: readonly ReportLine[];
  readonly weeded: readonly WeededLine[];
  readonly byReason: readonly ReasonCount[];
  readonly approvers: readonly string[];
  readonly closedOn: Day;
};

export type ReportInput = {
  readonly cadence: Cadence;
  readonly period: PeriodRecord;
  readonly children: readonly Child[];
  readonly nextEpicName: string | null;
  readonly today: Day;
};

export const buildReport = (input: ReportInput): Report => {
  const { period } = input;
  const summaries = new Map<IssueKey, string>([
    ...(period.cart?.items ?? []).map((item) => [item.key, item.summary] as const),
    ...input.children.map((child) => [child.key, child.summary] as const),
  ]);
  const line = (key: IssueKey): ReportLine => ({ key, summary: summaries.get(key) ?? '' });
  const weeded = period.decisions.flatMap((applied): readonly WeededLine[] =>
    applied.decision.kind === 'weed' ? [{ ...line(applied.key), reason: applied.decision.reason }] : [],
  );
  const weededKeys = new Set(weeded.map((each) => each.key));
  const decidedRollOvers = period.decisions.filter((applied) => applied.decision.kind === 'roll-over').map((applied) => applied.key);
  const ownChildren = input.children.filter((child) => child.parent === period.epic);
  const stillOpen = ownChildren.filter((child) => child.bucket !== 'done' && !weededKeys.has(child.key)).map((child) => child.key);
  const finished = ownChildren.filter((child) => child.bucket === 'done' && !weededKeys.has(child.key)).map((child) => child.key);
  const rolledOver = input.nextEpicName === null ? decidedRollOvers : [...decidedRollOvers, ...stillOpen];
  const byReason = mustieLetters
    .map((letter) => ({ letter, count: weeded.filter((each) => each.reason.letter === letter).length }))
    .filter((each) => each.count > 0);
  return {
    period: period.period,
    label: periodLabel(input.cadence, period.period),
    epic: period.epic,
    nextEpicName: input.nextEpicName,
    finished: finished.map(line),
    rolledOver: [...new Set(rolledOver)].map(line),
    leftOpen: input.nextEpicName === null ? stillOpen.map(line) : [],
    weeded,
    byReason,
    approvers: [...new Set(period.decisions.map((applied) => applied.by))],
    closedOn: input.today,
  };
};

const issueLine = (siteUrl: string, entry: ReportLine, suffix: string): readonly AdfInline[] => [
  link(entry.key, `${siteUrl}/browse/${entry.key}`),
  text(` ${entry.summary}${suffix}`),
];

const section = (heading: string, lines: readonly (readonly AdfInline[])[]): readonly AdfBlock[] =>
  lines.length === 0 ? [] : [paragraph(strong(heading)), bullets(lines)];

const approverLine = (approvers: readonly string[]): AdfBlock =>
  approvers.length === 0
    ? paragraph(text('No decisions recorded.'))
    : paragraph(
        text('Approved by '),
        ...approvers.flatMap((id, index) => (index === 0 ? [mention(id)] : [text(', '), mention(id)])),
        text('.'),
      );

export const reportAdf = (report: Report, siteUrl: string): AdfDoc => {
  const reasons = report.byReason.map((each) => `${mustieNames[each.letter]} ${String(each.count)}`).join(', ');
  return doc(
    paragraph(strong(`Weeding Report: ${report.label}`)),
    paragraph(
      text(
        `Finished ${String(report.finished.length)} · Rolled over ${String(report.rolledOver.length)} · Weeded ${String(report.weeded.length)}`,
      ),
    ),
    ...(reasons === '' ? [] : [paragraph(text(`Weeded by reason: ${reasons}.`))]),
    ...section(
      'Weeded',
      report.weeded.map((entry) => issueLine(siteUrl, entry, ` (${reasonText(entry.reason)})`)),
    ),
    ...section(
      report.nextEpicName === null ? 'Rolled over' : `Rolled over to ${report.nextEpicName}`,
      report.rolledOver.map((entry) => issueLine(siteUrl, entry, '')),
    ),
    ...section('Left open (series ended)', report.leftOpen.map((entry) => issueLine(siteUrl, entry, ''))),
    ...section('Finished', report.finished.map((entry) => issueLine(siteUrl, entry, ''))),
    approverLine(report.approvers),
  );
};
