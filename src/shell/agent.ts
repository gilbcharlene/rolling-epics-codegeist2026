import { parseDecisions, previewText, type PreviewLine } from '../core/agent';
import { choiceLabels, choiceOf } from '../core/cartview';
import { periodState } from '../core/history';
import { matchJql, matchTerms, rankMatches } from '../core/matches';
import { assertNever, mustieNames, type IssueKey, type WeedReason } from '../core/types';
import { seriesDetail } from './history';
import { projectKeyOf } from './mapping';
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

const siteUrlOf = (deps: AgentDeps, fallback: string): string => (deps.siteUrl === '' ? fallback : deps.siteUrl);
const cartUrl = (siteUrl: string, epic: IssueKey): string => `${siteUrl}/browse/${epic}`;
const ticketUrl = (siteUrl: string, key: string): string => `${siteUrl}/browse/${key}`;

export const agentCart = async (deps: AgentDeps, viewed: IssueKey): Promise<AgentAnswer> => {
  const located = await locate(deps.store, viewed);
  if (located === null) {
    return notRolling(viewed);
  }
  const epic = reviewEpicOf(located.series, viewed);
  const siteUrl = siteUrlOf(deps, located.series.siteUrl);
  const view = await panelView(deps, epic, siteUrl);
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
    weedingCartUrl: cartUrl(siteUrl, epic),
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
      url: ticketUrl(siteUrl, row.key),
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
  const siteUrl = siteUrlOf(deps, located?.series.siteUrl ?? '');
  const item = located?.period.cart?.items.find((each) => each.key === ticket);
  const visible = item === undefined ? undefined : (await deps.jira.statuses([item.key])).get(item.key);
  if (item === undefined || visible === undefined) {
    return { error: `${ticket} isn't in the Weeding Cart for ${epic}.` };
  }
  return {
    key: item.key,
    url: ticketUrl(siteUrl, item.key),
    summary: item.summary,
    status: visible,
    recommendation: choiceLabels[choiceOf(item.recommended)],
    reasons: item.reasons.map((reason) => ({ mustie: mustieNames[reason.letter], evidence: reason.evidence, by: reason.source === 'agent' ? 'AI judgment' : 'rule' })),
    evidence: item.evidence,
    rolledOver: item.rolloverCount,
    weedingCartUrl: cartUrl(siteUrl, epic),
  };
};

const previewReason = (reason: WeedReason): string => {
  if (reason.source === 'reviewer') {
    if (reason.letter === 'S' && reason.by !== undefined) {
      return `Superseded by ${reason.by} (your call)`;
    }
    if (reason.letter === 'E' && reason.at !== undefined) {
      return `Elsewhere: ${reason.at} (your call)`;
    }
    return `${mustieNames[reason.letter]} (your call)`;
  }
  return mustieNames[reason.letter];
};

const maxLinkedLookups = 25;
const maxSearchCandidates = 30;

export const agentFindMatches = async (deps: AgentDeps, viewed: IssueKey, ticket: IssueKey): Promise<AgentAnswer> => {
  const epic = await cartEpic(deps, viewed);
  if (epic === null) {
    return notRolling(viewed);
  }
  const located = await locate(deps.store, epic);
  const siteUrl = siteUrlOf(deps, located?.series.siteUrl ?? '');
  const cartItems = located?.period.cart?.items ?? [];
  const item = cartItems.find((each) => each.key === ticket);
  const visible = item === undefined ? undefined : (await deps.jira.statuses([item.key])).get(item.key);
  if (item === undefined || visible === undefined) {
    return { error: `${ticket} isn't in the Weeding Cart for ${epic}.` };
  }
  const [detail] = await deps.jira.issues([ticket], deps.timeZone);
  if (detail === undefined) {
    return { error: `${ticket} isn't in the Weeding Cart for ${epic}.` };
  }
  const linkedKeys = detail.links.slice(0, maxLinkedLookups);
  const jql = matchJql(ticket, matchTerms(detail.summary));
  const [linkedHits, searchHits] = await Promise.all([
    linkedKeys.length === 0 ? Promise.resolve([]) : deps.jira.searchRelated(`key in (${linkedKeys.join(', ')})`, maxLinkedLookups),
    jql === null ? Promise.resolve([]) : deps.jira.searchRelated(jql, maxSearchCandidates),
  ]);
  const cartKeys = new Set(cartItems.map((each) => each.key));
  const ranked = rankMatches(
    { key: ticket, project: projectKeyOf(ticket), summary: detail.summary, links: detail.links },
    [...linkedHits, ...searchHits],
    cartKeys,
  );
  return {
    key: ticket,
    url: ticketUrl(siteUrl, ticket),
    summary: detail.summary,
    weedingCartUrl: cartUrl(siteUrl, epic),
    matches: ranked.map((match) => ({
      key: match.key,
      url: ticketUrl(siteUrl, match.key),
      project: match.project,
      summary: match.summary,
      status: match.status,
      issueType: match.issueType,
      updated: match.updated.slice(0, 10),
      scope: match.scope,
      alreadyLinked: match.alreadyLinked,
      matchedTerms: [...match.matchedTerms],
    })),
    ...(ranked.length === 0 ? { message: 'No similar or linked tickets found across projects you can view.' } : {}),
    note: 'To weed and link a match, call prepare-decisions with KEY=weed-superseded:TARGET or KEY=weed-elsewhere:TARGET.',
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
  const targets = [...new Set(parsed.pairs.flatMap((pair) => (pair.target === undefined ? [] : [pair.target])))];
  const visible = new Set<string>((await deps.jira.statuses([...plan.requests.map((request) => request.key), ...targets])).keys());
  const hidden = parsed.pairs.filter((pair) => !visible.has(pair.key));
  if (hidden.length > 0) {
    return { error: `${hidden.map((pair) => pair.key).join(', ')} isn't in the Weeding Cart.` };
  }
  const missingTargets = targets.filter((target) => !visible.has(target));
  if (missingTargets.length > 0) {
    return { error: `${missingTargets.join(', ')} wasn't found or you can't view it.` };
  }
  const view = await panelView(deps, epic, deps.siteUrl);
  const nextName = view.kind === 'rolling' ? (view.cart?.next ?? null) : null;
  const lines: PreviewLine[] = plan.requests.map((request) => {
    const item = items.find((each) => each.key === request.key);
    return {
      key: request.key,
      summary: item?.summary ?? '',
      choice: choiceOf(request.decision),
      reason: request.decision.kind === 'weed' ? previewReason(request.decision.reason) : null,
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

const appliedAnswer = (siteUrl: string, epic: IssueKey, count: number): AgentAnswer => ({
  applied: count,
  weedingCartUrl: cartUrl(siteUrl, epic),
  restoreHint: 'Weeded tickets can be restored from the History tab after the period closes.',
});

export const agentApply = async (deps: AgentDeps, previewId: string): Promise<AgentAnswer> => {
  const preview = await deps.store.preview(previewId);
  if (preview === null || preview.accountId !== deps.accountId) {
    console.info('agent apply refused', { preview: previewId, outcome: preview === null ? 'unknown' : 'other-user' });
    return { error: 'That preview is unknown. Call prepare-decisions again.' };
  }
  const located = await locate(deps.store, preview.epic);
  const siteUrl = siteUrlOf(deps, located?.series.siteUrl ?? '');
  switch (preview.progress.kind) {
    case 'applied':
      console.info('agent apply repeated', { preview: previewId });
      return appliedAnswer(siteUrl, preview.epic, preview.progress.count);
    case 'applying':
      return { applying: true, message: 'These decisions are being applied now. Check the Weeding Cart in a moment.', weedingCartUrl: cartUrl(siteUrl, preview.epic) };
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
  return appliedAnswer(siteUrl, preview.epic, result.count);
};

export const agentHistory = async (deps: AgentDeps, viewed: IssueKey): Promise<AgentAnswer> => {
  const located = await locate(deps.store, viewed);
  if (located === null) {
    return notRolling(viewed);
  }
  const siteUrl = siteUrlOf(deps, located.series.siteUrl);
  const detail = await seriesDetail(deps, located.series);
  const reports = detail.periods.flatMap((period) =>
    period.report === null
      ? []
      : [{ epic: period.epic, ...period.report, weeded: period.report.weeded.map((line) => ({ ...line, url: ticketUrl(siteUrl, line.key) })) }],
  );
  return {
    series: detail.name,
    cadence: detail.cadence,
    reports: reports.length === 0 ? 'No period has closed yet, so there is no Weeding Report.' : reports,
  };
};
