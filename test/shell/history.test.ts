import { noDemoAges } from '../../src/core/seed';
import { describe, expect, it } from 'vitest';
import { plainText } from '../../src/core/adf';
import { dayOf } from '../../src/core/period';
import type { IssueKey, PeriodIndex } from '../../src/core/types';
import { agentApply, agentCart, agentExplain, agentFindMatches, agentHistory, agentPrepare, previewLifetimeMs, type AgentDeps } from '../../src/shell/agent';
import { projectSeries, restoreTicket, seriesDetail } from '../../src/shell/history';
import type { StoredSeries } from '../../src/shell/ports';
import { runRollover } from '../../src/shell/rollover';
import { KvsStore } from '../../src/shell/store';
import { child, epicKey, key, q4, seriesRecord } from '../core/fixtures';
import { FakeJira, fixedLlm, memoryKeyValue } from './fakes';

const utc = (year: number, month: number, date: number) => Date.UTC(year, month - 1, date, 12);
const siteUrl = 'https://example.atlassian.net';

const rolledOver = async () => {
  const jira = new FakeJira();
  jira.add(child({ key: epicKey, summary: 'Tech Debt', issueType: 'Epic' }), null);
  jira.add(child({ key: key('TD-1'), created: dayOf(2026, 11, 2), updated: dayOf(2026, 12, 20) }), epicKey);
  jira.add(child({ key: key('TD-2'), summary: 'Speed up search', created: dayOf(2025, 1, 6), updated: dayOf(2025, 2, 1) }), epicKey);
  jira.add(child({ key: key('TD-3'), summary: 'Speed up search results', created: dayOf(2025, 1, 6), updated: dayOf(2026, 12, 1), bucket: 'in-progress', sprintEnd: dayOf(2027, 1, 9) }), epicKey);
  const store = new KvsStore(memoryKeyValue());
  const series: StoredSeries = { id: epicKey, timeZone: 'UTC', siteUrl, record: seriesRecord(), failure: null };
  await store.save(series);
  await store.indexEpic(epicKey, epicKey);
  const roll = (today: ReturnType<typeof dayOf>) =>
    runRollover({ jira, store, llm: fixedLlm('{"tickets":[]}'), now: 0, demoAges: noDemoAges, log: () => undefined }, epicKey, today);
  await roll(dayOf(2027, 1, 1));
  let ids = 0;
  const deps = (now: number, accountId = 'approver-1'): AgentDeps => ({
    jira,
    store,
    now,
    timeZone: 'UTC',
    accountId,
    siteUrl,
    newId: () => `preview-${String((ids += 1))}`,
  });
  return { jira, store, deps, roll, next: jira.created[0] as IssueKey };
};

const errorOrNothing = (answer: Readonly<Record<string, unknown>>) => ({ ...answer, error: typeof answer['error'] === 'string' ? answer['error'] : '' });

const previewIdOf = (answer: Readonly<Record<string, unknown>>): string => {
  const { previewId } = answer;
  if (typeof previewId !== 'string') {
    throw new Error(`No preview: ${JSON.stringify(answer)}`);
  }
  return previewId;
};

const closedWithWeedSetup = async () => {
  const setup = await rolledOver();
  const id = previewIdOf(await agentPrepare(setup.deps(utc(2027, 1, 5)), epicKey, 'TD-2=weed'));
  await agentApply(setup.deps(utc(2027, 1, 5)), id);
  await setup.roll(dayOf(2027, 1, 16));
  return setup;
};

describe('the Weeding agent', () => {
  it('finds the open cart from the new epic and links to it', async () => {
    const { deps, next } = await rolledOver();
    const answer = await agentCart(deps(utc(2027, 1, 5)), next);
    expect(answer).toMatchObject({ epic: epicKey, weedingCartUrl: `${siteUrl}/browse/${epicKey}`, daysLeft: 10, rollsOverTo: 'Tech Debt — Q1 2027' });
    expect(answer['counts']).toEqual({ total: 3, decided: 0, recommended: { 'Roll over': 1, Stay: 1, Weed: 1 } });
    expect(answer['tickets']).toEqual([
      expect.objectContaining({ key: 'TD-1', url: `${siteUrl}/browse/TD-1`, recommendation: 'Roll over', mustie: [] }),
      expect.objectContaining({ key: 'TD-2', recommendation: 'Weed', mustie: ['Irrelevant'] }),
      expect.objectContaining({ key: 'TD-3', recommendation: 'Stay' }),
    ]);
  });

  it('explains a ticket with its evidence and refuses tickets outside the cart or out of sight', async () => {
    const { jira, deps } = await rolledOver();
    const now = deps(utc(2027, 1, 5));
    expect(await agentExplain(now, epicKey, 'TD-2')).toMatchObject({ key: 'TD-2', recommendation: 'Weed', reasons: [{ mustie: 'Irrelevant', by: 'rule' }] });
    expect(await agentExplain(now, epicKey, 'TD-99')).toEqual({ error: `TD-99 isn't in the Weeding Cart for ${epicKey}.` });
    jira.hidden.add(key('TD-2'));
    expect(await agentExplain(now, epicKey, 'TD-2')).toEqual({ error: `TD-2 isn't in the Weeding Cart for ${epicKey}.` });
  });

  it('changes nothing until the same user applies a stored preview, once', async () => {
    const { jira, deps } = await rolledOver();
    const prepared = await agentPrepare(deps(utc(2027, 1, 5)), epicKey, 'td-2=weed');
    expect(prepared['confirm']).toBe('Weed 1?\nTD-2 Speed up search: closes as Irrelevant, with a comment and a weeded label.');
    expect(jira.issuesByKey.get(key('TD-2'))?.ticket.bucket).toBe('not-started');
    const id = previewIdOf(prepared);
    expect(errorOrNothing(await agentApply(deps(utc(2027, 1, 5), 'someone-else'), id)).error).toContain('unknown');
    expect(jira.issuesByKey.get(key('TD-2'))?.ticket.bucket).toBe('not-started');
    const again = previewIdOf(await agentPrepare(deps(utc(2027, 1, 5)), epicKey, 'TD-2=weed'));
    expect(await agentApply(deps(utc(2027, 1, 5)), again)).toMatchObject({ applied: 1, weedingCartUrl: `${siteUrl}/browse/${epicKey}` });
    expect(jira.issuesByKey.get(key('TD-2'))?.ticket).toMatchObject({ bucket: 'done', labels: ['weeded-irrelevant'] });
    const comments = jira.comments.length;
    expect(await agentApply(deps(utc(2027, 1, 5) + previewLifetimeMs + 1), again)).toMatchObject({ applied: 1 });
    expect(jira.comments.length).toBe(comments);
  });

  it('refuses an expired preview and bad decisions', async () => {
    const { jira, deps } = await rolledOver();
    const id = previewIdOf(await agentPrepare(deps(utc(2027, 1, 5)), epicKey, 'TD-2=weed'));
    expect(errorOrNothing(await agentApply(deps(utc(2027, 1, 5) + previewLifetimeMs + 1), id)).error).toContain('expired');
    expect(jira.issuesByKey.get(key('TD-2'))?.ticket.bucket).toBe('not-started');
    expect(await agentPrepare(deps(utc(2027, 1, 5)), epicKey, 'TD-1=stay')).toEqual({ error: "TD-1 can't be set that way." });
    expect(await agentPrepare(deps(utc(2027, 1, 5)), epicKey, 'TD-2=delete')).toEqual({ error: '"TD-2=delete" needs weed, weed-<reason>, roll-over or stay.' });
    expect(errorOrNothing(await agentPrepare(deps(utc(2027, 1, 5)), key('TD-1'), 'TD-2=weed')).error).toContain("isn't a rolling epic");
  });

  it('finds cross-project matches and respects visibility', async () => {
    const { jira, deps } = await rolledOver();
    jira.add(child({ key: key('PAY-42'), summary: 'Speed up search indexing' }), null);
    jira.add(child({ key: key('OPS-9'), summary: 'Search cluster alerts' }), null);
    jira.hidden.add(key('OPS-9'));
    const found = await agentFindMatches(deps(utc(2027, 1, 5)), epicKey, key('TD-2'));
    expect(found).toMatchObject({ key: 'TD-2', url: `${siteUrl}/browse/TD-2`, weedingCartUrl: `${siteUrl}/browse/${epicKey}` });
    expect(found['matches']).toEqual([
      expect.objectContaining({ key: 'PAY-42', url: `${siteUrl}/browse/PAY-42`, project: 'PAY', scope: 'other-project', alreadyLinked: false }),
      expect.objectContaining({ key: 'TD-3', project: 'TD', scope: 'in-cart', alreadyLinked: false }),
      expect.objectContaining({ key: 'TD-1', project: 'TD', scope: 'in-cart', alreadyLinked: false }),
    ]);
    expect(await agentFindMatches(deps(utc(2027, 1, 5)), epicKey, key('TD-99'))).toEqual({ error: `TD-99 isn't in the Weeding Cart for ${epicKey}.` });
  });

  it('weeds with a reviewer target key, links the target, and rejects missing or hidden targets', async () => {
    const { jira, deps } = await rolledOver();
    jira.add(child({ key: key('PAY-42'), summary: 'Speed up search indexing' }), null);
    jira.add(child({ key: key('OPS-9'), summary: 'Hidden target' }), null);
    jira.hidden.add(key('OPS-9'));
    expect(await agentPrepare(deps(utc(2027, 1, 5)), epicKey, 'TD-1=weed-elsewhere:OPS-9')).toEqual({
      error: "OPS-9 wasn't found or you can't view it.",
    });
    expect(await agentPrepare(deps(utc(2027, 1, 5)), epicKey, 'TD-1=weed-elsewhere:MISSING-1')).toEqual({
      error: "MISSING-1 wasn't found or you can't view it.",
    });
    const prepared = await agentPrepare(deps(utc(2027, 1, 5)), epicKey, 'TD-1=weed-elsewhere:PAY-42, TD-2=weed-superseded:PAY-42');
    expect(prepared['confirm']).toBe(
      [
        'Weed 2?',
        'TD-1 Cache search results: closes as Elsewhere: PAY-42 (your call), with a comment and a weeded label.',
        'TD-2 Speed up search: closes as Superseded by PAY-42 (your call), with a comment and a weeded label.',
      ].join('\n'),
    );
    const id = previewIdOf(prepared);
    expect(await agentApply(deps(utc(2027, 1, 5)), id)).toMatchObject({ applied: 2 });
    expect(jira.links).toEqual(
      expect.arrayContaining([
        { kind: 'relates', from: key('TD-1'), to: key('PAY-42') },
        { kind: 'duplicate', from: key('TD-2'), to: key('PAY-42') },
      ]),
    );
    const td1Comment = jira.comments.find((each) => each.issue === key('TD-1'));
    expect(td1Comment && plainText(td1Comment.body)).toContain("Elsewhere: PAY-42 (reviewer's call)");
    const td2Comment = jira.comments.find((each) => each.issue === key('TD-2'));
    expect(td2Comment && plainText(td2Comment.body)).toContain("Superseded by PAY-42 (reviewer's call)");
  });
});

describe('history and restore', () => {
  it('stores the Weeding Report at close and shows it in History', async () => {
    const { store, deps, next } = await closedWithWeedSetup();
    const series = await store.load(epicKey);
    if (series === null) {
      throw new Error('missing series');
    }
    const detail = await seriesDetail(deps(utc(2027, 1, 20)), series);
    expect(detail.periods.map((period) => [period.label, period.state])).toEqual([
      ['Q4 2026', 'closed'],
      ['Q1 2027', 'current'],
    ]);
    expect(detail.periods[0]?.report).toMatchObject({
      label: 'Q4 2026',
      weeded: [{ key: 'TD-2', reason: 'Irrelevant', restored: false }],
      byReason: [{ name: 'Irrelevant', count: 1 }],
      approvers: ['approver-1'],
    });
    expect(detail.review).toBe('Opens Apr 1, 2027');
    expect((await agentHistory(deps(utc(2027, 1, 20)), next))['reports']).toHaveLength(1);
  });

  it('lists the series on its project page', async () => {
    const { deps, next } = await closedWithWeedSetup();
    expect(await projectSeries(deps(utc(2027, 1, 20)), 'TD', siteUrl)).toEqual({
      siteUrl,
      dev: false,
      demo: false,
      rows: [
        expect.objectContaining({ id: epicKey, name: 'Tech Debt', cadence: 'Quarterly', currentEpic: next, review: 'Opens Apr 1, 2027', needsReview: false, ended: false, ends: 'Never' }),
      ],
    });
    expect((await projectSeries(deps(utc(2027, 1, 20)), 'OTHER', siteUrl)).rows).toEqual([]);
  });

  it('restores a weeded ticket into the open epic once', async () => {
    const { jira, store, deps, next } = await closedWithWeedSetup();
    const series = await store.load(epicKey);
    if (series === null) {
      throw new Error('missing series');
    }
    const now = deps(utc(2027, 1, 20));
    expect(await restoreTicket(now, series, q4, key('TD-2'), 'approver-1')).toEqual({ kind: 'restored', target: 'Tech Debt — Q1 2027' });
    const restored = jira.issuesByKey.get(key('TD-2'));
    expect(restored?.parent).toBe(next);
    expect(restored?.ticket).toMatchObject({ bucket: 'not-started', labels: [] });
    const comment = jira.comments.filter((each) => each.issue === key('TD-2')).at(-1);
    expect(comment && plainText(comment.body)).toContain('Restored from the Q4 2026 Weeding Report to Tech Debt — Q1 2027');
    expect(await restoreTicket(now, series, q4, key('TD-2'), 'approver-1')).toEqual({ kind: 'failed', message: 'TD-2 is already restored.' });
    expect(await restoreTicket(now, series, q4, key('TD-1'), 'approver-1')).toEqual({ kind: 'failed', message: "TD-1 wasn't weeded in Q4 2026." });
    expect(await restoreTicket(now, series, (q4 + 1) as PeriodIndex, key('TD-2'), 'approver-1')).toEqual({ kind: 'failed', message: 'No Weeding Report for that period.' });
  });

  it('keeps the report unchanged when Jira refuses the restore', async () => {
    const { jira, store, deps } = await closedWithWeedSetup();
    const series = await store.load(epicKey);
    if (series === null) {
      throw new Error('missing series');
    }
    jira.failNext = { method: 'reopen', status: 403 };
    expect(await restoreTicket(deps(utc(2027, 1, 20)), series, q4, key('TD-2'), 'approver-1')).toMatchObject({ kind: 'failed' });
    expect((await store.loadReport(epicKey, q4))?.restored).toEqual([]);
  });

  it('does not duplicate the restore comment when retrying after saving the report fails', async () => {
    const { jira, store, deps } = await closedWithWeedSetup();
    const series = await store.load(epicKey);
    if (series === null) {
      throw new Error('missing series');
    }
    const originalSave = store.saveReport.bind(store);
    let failed = false;
    store.saveReport = async (id, stored) => {
      if (!failed) {
        failed = true;
        throw new Error('kvs down');
      }
      await originalSave(id, stored);
    };
    const now = deps(utc(2027, 1, 20));
    expect(await restoreTicket(now, series, q4, key('TD-2'), 'approver-1')).toMatchObject({ kind: 'failed' });
    expect(await restoreTicket(now, series, q4, key('TD-2'), 'approver-1')).toEqual({ kind: 'restored', target: 'Tech Debt — Q1 2027' });
    const restoreComments = jira.comments.filter((each) => each.issue === key('TD-2') && plainText(each.body).includes('Restored from'));
    expect(restoreComments).toHaveLength(1);
  });

  it('falls back to the stored series siteUrl when agent siteUrl is empty', async () => {
    const { deps } = await rolledOver();
    const answer = await agentCart({ ...deps(utc(2027, 1, 5)), siteUrl: '' }, epicKey);
    expect(answer).toMatchObject({ weedingCartUrl: `${siteUrl}/browse/${epicKey}` });
  });

  it('keeps byReason aligned with visible weeded tickets', async () => {
    const { jira, store, deps } = await closedWithWeedSetup();
    const series = await store.load(epicKey);
    if (series === null) {
      throw new Error('missing series');
    }
    jira.hidden.add(key('TD-2'));
    const detail = await seriesDetail(deps(utc(2027, 1, 20)), series);
    expect(detail.periods[0]?.report?.weeded).toEqual([]);
    expect(detail.periods[0]?.report?.byReason).toEqual([]);
  });
});
