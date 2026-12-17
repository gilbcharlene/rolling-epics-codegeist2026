import { parseDecisions, previewText, type PreviewLine } from '../core/agent';
import { choiceLabels, choiceOf } from '../core/cartview';
import { periodState } from '../core/history';
import { assertNever, mustieNames, type IssueKey } from '../core/types';
import { seriesDetail } from './history';
import type { StoredSeries } from './ports';
import { locate, panelView, planChoices, runChoicePlan, type UiDeps } from './ui';

export type AgentDeps = UiDeps & { readonly accountId: string; readonly siteUrl: string; readonly newId: () => string };

export type AgentAnswer = Readonly<Record<string, unknown>>;

export const previewLifetimeMs = 15 * 60 * 1000;

const notRolling = (epic: IssueKey): AgentAnswer => ({
  error: `${epic} isn't a rolling epic. Ask the user to open a rolling epic, or to name one.`,
});

const reviewEpicOf = (series: StoredSeries, viewed: IssueKey): IssueKey => {
  const viewedPeriod = series.record.periods.find((period) => period.epic === viewed);
  if (viewedPeriod !== undefined && periodState(viewedPeriod) === 'review') {
    return viewed;
  }
  return series.record.periods.find((period) => periodState(period) === 'review')?.epic ?? viewed;
};

const cartEpic = async (deps: AgentDeps, viewed: IssueKey): Promise<IssueKey | null> => {
  const located = await locate(deps.store, viewed);
  return located === null ? null : reviewEpicOf(located.series, viewed);
};

const cartUrl = (deps: AgentDeps, epic: IssueKey): string => `${deps.siteUrl}/browse/${epic}`;
const ticketUrl = (deps: AgentDeps, key: string): string => `${deps.siteUrl}/browse/${key}`;

export const agentCart = async (deps: AgentDeps, viewed: IssueKey): Promise<AgentAnswer> => {
  const epic = await cartEpic(deps, viewed);
  if (epic === null) {
    return notRolling(viewed);
  }
  const view = await panelView(deps, epic, deps.siteUrl);
  if (view.kind === 'not-rolling') {
    return notRolling(viewed);
  }
  if (view.cart === null) {
    return {
      epic,
      series: view.cadence,
      message: view.nextCartOn === null ? 'This period is closed. It has no open Weeding Cart.' : `No Weeding Cart is open. The next one opens ${view.nextCartOn}.`,
    };
  }
  return {
    epic,
    weedingCartUrl: cartUrl(deps, epic),
    reviewCloses: view.cart.closesOn,
    daysLeft: view.cart.daysLeft,
    rollsOverTo: view.cart.next,
    counts: {
      total: view.cart.rows.length,
      decided: view.cart.rows.filter((row) => row.applied !== null).length,
      recommended: Object.fromEntries(
        Object.entries(choiceLabels).map(([choice, label]) => [label, view.cart?.rows.filter((row) => row.recommended === choice).length ?? 0]),
      ),
    },
    countsNote: 'Quote these counts. Do not count the tickets yourself.',
    weedingNote: 'Any ticket can be weeded. A ticket with no MUSTIE reason needs the user\'s reason: send KEY=weed-<reason>.',
    tickets: view.cart.rows.map((row) => ({
      key: row.key,
      url: ticketUrl(deps, row.key),
      summary: row.summary,
      status: row.status,
      recommendation: choiceLabels[row.recommended],
      mustie: row.tags.map((tag) => `${tag.name}${tag.byAgent ? ' (AI)' : ''}`),
      why: row.why,
      history: row.history,
      allowed: row.choices.map((choice) => choiceLabels[choice]),
      decided: row.applied === null ? null : choiceLabels[row.applied],
    })),
  };
};

export const agentExplain = async (deps: AgentDeps, viewed: IssueKey, ticket: string): Promise<AgentAnswer> => {
  const epic = await cartEpic(deps, viewed);
  if (epic === null) {
    return notRolling(viewed);
  }
  const located = await locate(deps.store, epic);
  const item = located?.period.cart?.items.find((each) => each.key === ticket);
  const visible = item === undefined ? undefined : (await deps.jira.statuses([item.key])).get(item.key);
  if (item === undefined || visible === undefined) {
    return { error: `${ticket} isn't in the Weeding Cart for ${epic}.` };
  }
  return {
    key: item.key,
    url: ticketUrl(deps, item.key),
    summary: item.summary,
    status: visible,
    recommendation: choiceLabels[choiceOf(item.recommended)],
    reasons: item.reasons.map((reason) => ({ mustie: mustieNames[reason.letter], evidence: reason.evidence, by: reason.source === 'agent' ? 'AI judgment' : 'rule' })),
    evidence: item.evidence,
    rolledOver: item.rolloverCount,
    weedingCartUrl: cartUrl(deps, epic),
  };
};

export const agentPrepare = async (deps: AgentDeps, viewed: IssueKey, decisions: string): Promise<AgentAnswer> => {
  const parsed = parseDecisions(decisions);
  if (parsed.kind === 'invalid') {
    return { error: parsed.problems.join(' ') };
  }
  const epic = await cartEpic(deps, viewed);
  if (epic === null) {
    return notRolling(viewed);
  }
  const plan = await planChoices(deps, epic, deps.accountId, parsed.pairs);
  if (plan.kind === 'failed') {
    return { error: plan.message };
  }
  if (plan.kind === 'rejected') {
    return {
      error: plan.problems
        .map((each) => (each.problem === 'not-in-cart' ? `${each.key} isn't in the Weeding Cart.` : `${each.key} can't be set that way.`))
        .join(' '),
    };
  }
  const located = await locate(deps.store, epic);
  const items = located?.period.cart?.items ?? [];
  const visible = new Set<string>((await deps.jira.statuses(plan.requests.map((request) => request.key))).keys());
  const hidden = parsed.pairs.filter((pair) => !visible.has(pair.key));
  if (hidden.length > 0) {
    return { error: `${hidden.map((pair) => pair.key).join(', ')} isn't in the Weeding Cart.` };
  }
  const view = await panelView(deps, epic, deps.siteUrl);
  const nextName = view.kind === 'rolling' ? (view.cart?.next ?? null) : null;
  const lines: PreviewLine[] = plan.requests.map((request) => {
    const item = items.find((each) => each.key === request.key);
    return {
      key: request.key,
      summary: item?.summary ?? '',
      choice: choiceOf(request.decision),
      reason: request.decision.kind === 'weed' ? `${mustieNames[request.decision.reason.letter]}${request.decision.reason.source === 'reviewer' ? ' (your call)' : ''}` : null,
      nextName,
    };
  });
  const id = deps.newId();
  await deps.store.savePreview({ id, accountId: deps.accountId, epic, pairs: parsed.pairs, expiresAt: deps.now + previewLifetimeMs, progress: { kind: 'ready' } });
  console.info('agent preview saved', { preview: id, epic, decisions: parsed.pairs.length });
  return {
    previewId: id,
    confirm: previewText(lines),
    instruction: 'Show this to the user exactly and ask them to confirm. Call apply-decisions with this previewId only after they confirm.',
  };
};

const appliedAnswer = (deps: AgentDeps, epic: IssueKey, count: number): AgentAnswer => ({
  applied: count,
  weedingCartUrl: cartUrl(deps, epic),
  restoreHint: 'Weeded tickets can be restored from the History tab after the period closes.',
});

export const agentApply = async (deps: AgentDeps, previewId: string): Promise<AgentAnswer> => {
  const preview = await deps.store.preview(previewId);
  if (preview === null || preview.accountId !== deps.accountId) {
    console.info('agent apply refused', { preview: previewId, outcome: preview === null ? 'unknown' : 'other-user' });
    return { error: 'That preview is unknown. Call prepare-decisions again.' };
  }
  switch (preview.progress.kind) {
    case 'applied':
      console.info('agent apply repeated', { preview: previewId });
      return appliedAnswer(deps, preview.epic, preview.progress.count);
    case 'applying':
      return { applying: true, message: 'These decisions are being applied now. Check the Weeding Cart in a moment.', weedingCartUrl: cartUrl(deps, preview.epic) };
    case 'ready':
      break;
    default:
      return assertNever(preview.progress);
  }
  if (preview.expiresAt < deps.now) {
    console.info('agent apply refused', { preview: previewId, outcome: 'expired' });
    await deps.store.deletePreview(previewId);
    return { error: 'That preview expired. Call prepare-decisions again.' };
  }
  await deps.store.savePreview({ ...preview, progress: { kind: 'applying' } });
  const plan = await planChoices(deps, preview.epic, deps.accountId, preview.pairs);
  if (plan.kind !== 'planned') {
    console.info('agent apply refused', { preview: previewId, outcome: `cart-changed:${plan.kind}` });
    await deps.store.deletePreview(previewId);
    return { error: 'The Weeding Cart changed since the preview. Call prepare-decisions again.' };
  }
  const result = await runChoicePlan(deps, plan.series, plan.ops, plan.requests.length);
  if (result.kind !== 'applied') {
    await deps.store.deletePreview(previewId);
    return { error: result.kind === 'failed' ? result.message : 'Rejected.' };
  }
  await deps.store.savePreview({ ...preview, progress: { kind: 'applied', count: result.count } });
  return appliedAnswer(deps, preview.epic, result.count);
};

export const agentHistory = async (deps: AgentDeps, viewed: IssueKey): Promise<AgentAnswer> => {
  const located = await locate(deps.store, viewed);
  if (located === null) {
    return notRolling(viewed);
  }
  const detail = await seriesDetail(deps, located.series);
  const reports = detail.periods.flatMap((period) =>
    period.report === null
      ? []
      : [{ epic: period.epic, ...period.report, weeded: period.report.weeded.map((line) => ({ ...line, url: ticketUrl(deps, line.key) })) }],
  );
  return {
    series: detail.name,
    cadence: detail.cadence,
    reports: reports.length === 0 ? 'No period has closed yet, so there is no Weeding Report.' : reports,
  };
};
