import { noDemoAges } from '../../src/core/seed';
import { judge, maxContextTickets, selectContext } from '../../src/shell/llm';
import { executePlan } from '../../src/shell/execute';
import { q4 } from '../core/fixtures';
import { describe, expect, it } from 'vitest';
import { plainText } from '../../src/core/adf';
import { dayOf, isoOfDay } from '../../src/core/period';
import type { IssueKey } from '../../src/core/types';
import { RateLimitedError, type StoredSeries } from '../../src/shell/ports';
import { runRollover, type RolloverDeps } from '../../src/shell/rollover';
import { KvsStore } from '../../src/shell/store';
import { child, epicKey, key, seriesRecord } from '../core/fixtures';
import { FakeJira, fixedLlm, memoryKeyValue } from './fakes';

const seriesId = 'series-1';
const periodEnds = dayOf(2027, 1, 1);
const windowCloses = dayOf(2027, 1, 15);

const duplicateReply = JSON.stringify({
  tickets: [{ key: 'TD-2', signals: [{ letter: 'S', evidence: 'Same goal as TD-3.', relatedKey: 'TD-3' }] }],
});

const setup = async (reply: string | Error = duplicateReply) => {
  const jira = new FakeJira();
  jira.add({ ...child({ key: epicKey, summary: 'Tech Debt — Q4 2026', issueType: 'Epic' }) }, null);
  jira.add(child({ key: key('TD-1'), created: dayOf(2026, 11, 2), updated: dayOf(2026, 12, 20) }), epicKey);
  jira.add(child({ key: key('TD-2'), summary: 'Speed up search', created: dayOf(2025, 1, 6), updated: dayOf(2025, 2, 1) }), epicKey);
  jira.add(child({ key: key('TD-3'), summary: 'Speed up search results', created: dayOf(2025, 1, 6), updated: dayOf(2026, 12, 1), bucket: 'in-progress' }), epicKey);
  const kv = memoryKeyValue();
  const store = new KvsStore(kv);
  const series: StoredSeries = { id: seriesId, timeZone: 'UTC', siteUrl: 'https://example.atlassian.net', record: seriesRecord(), failure: null };
  await store.save(series);
  await store.indexEpic(epicKey, seriesId);
  const llm = fixedLlm(reply);
  const logs: string[] = [];
  const deps: RolloverDeps = { jira, store, llm, now: 0, demoAges: noDemoAges, log: (message) => logs.push(message) };
  return { jira, kv, store, llm, deps };
};

const loaded = async (store: KvsStore): Promise<StoredSeries> => {
  const series = await store.load(seriesId);
  if (series === null) {
    throw new Error('series missing');
  }
  return series;
};

describe('runRollover', () => {
  it('creates and links the next epic, then stores a cart with agent reasons', async () => {
    const { jira, store, llm, deps } = await setup();
    const outcome = await runRollover(deps, seriesId, periodEnds);
    expect(outcome).toMatchObject({ kind: 'ran', result: 'done' });
    expect(jira.created).toHaveLength(1);
    const next = jira.created[0] as IssueKey;
    expect(jira.issuesByKey.get(next)?.summary).toBe('Tech Debt — Q1 2027');
    expect(jira.links).toEqual([{ kind: 'relates', from: epicKey, to: next }]);
    expect(await store.seriesForEpic(next)).toBe(seriesId);
    expect([...jira.panels]).toEqual([next]);
    const series = await loaded(store);
    const [reviewed, upcoming] = series.record.periods;
    expect(upcoming?.epic).toBe(next);
    expect(reviewed?.chained).toBe(true);
    expect(reviewed?.milestones).toEqual(['notified']);
    const td2 = reviewed?.cart?.items.find((item) => item.key === 'TD-2');
    expect(td2?.recommended).toMatchObject({ kind: 'weed', reason: { letter: 'S', source: 'agent', by: 'TD-3' } });
    expect(reviewed?.cart?.items.map((item) => item.key)).toEqual(['TD-1', 'TD-2', 'TD-3']);
    expect(llm.calls).toHaveLength(1);
    expect(jira.comments.map((each) => each.issue)).toEqual([epicKey]);
  });

  it('is idempotent: a second run the same day does nothing', async () => {
    const { jira, deps } = await setup();
    await runRollover(deps, seriesId, periodEnds);
    const comments = jira.comments.length;
    expect(await runRollover(deps, seriesId, periodEnds)).toEqual({ kind: 'nothing-due' });
    expect(jira.created).toHaveLength(1);
    expect(jira.comments).toHaveLength(comments);
  });

  it('falls back to rule reasons when the model fails', async () => {
    const { store, deps } = await setup(new Error('model down'));
    expect(await runRollover(deps, seriesId, periodEnds)).toMatchObject({ result: 'done' });
    const cart = (await loaded(store)).record.periods[0]?.cart;
    expect(cart?.items.flatMap((item) => item.reasons).every((reason) => reason.source === 'rule')).toBe(true);
    expect(cart?.items).toHaveLength(3);
  });

  it('moves open tickets and closes the epic when the window closes', async () => {
    const { jira, store, deps } = await setup();
    await runRollover(deps, seriesId, periodEnds);
    await runRollover(deps, seriesId, windowCloses);
    const next = jira.created[0] as IssueKey;
    expect(['TD-1', 'TD-2', 'TD-3'].map((each) => jira.issuesByKey.get(key(each))?.parent)).toEqual([next, next, next]);
    expect(jira.issuesByKey.get(epicKey)?.ticket.bucket).toBe('done');
    const series = await loaded(store);
    expect(series.record.periods[0]?.milestones).toContain('closed');
    expect(series.record.rollovers.map((each) => each.key)).toEqual(['TD-1', 'TD-2', 'TD-3']);
  });

  it('catches up across several missed periods with real epic keys', async () => {
    const { jira, store, deps } = await setup();
    await runRollover(deps, seriesId, dayOf(2027, 8, 1));
    expect(jira.created.map((each) => jira.issuesByKey.get(each)?.summary)).toEqual([
      'Tech Debt — Q1 2027',
      'Tech Debt — Q2 2027',
      'Tech Debt — Q3 2027',
    ]);
    const series = await loaded(store);
    expect(series.record.periods.map((period) => period.epic)).toEqual([epicKey, ...jira.created]);
    expect(series.record.periods.flatMap((period) => [period.epic])).not.toContainEqual(expect.stringMatching(/^SIM-/));
  });

  it('records a failure, posts one notice, and recovers on the next run', async () => {
    const { jira, store, deps } = await setup();
    jira.failNext = { method: 'link', status: 500 };
    expect(await runRollover(deps, seriesId, periodEnds)).toMatchObject({ result: 'failed' });
    const failed = await loaded(store);
    expect(failed.failure).toEqual({ code: 'link-500', on: isoOfDay(periodEnds) });
    expect(jira.comments.map((each) => plainText(each.body))).toEqual([expect.stringContaining("couldn't finish this rollover (link-500)")]);
    expect(await runRollover(deps, seriesId, periodEnds)).toMatchObject({ result: 'done' });
    expect((await loaded(store)).failure).toBeNull();
    expect(jira.created).toHaveLength(1);
  });

  it('adopts an epic created before a crash instead of creating a second one', async () => {
    const { jira, kv, deps } = await setup();
    const original = jira.createEpicFrom.bind(jira);
    let crashed = false;
    jira.createEpicFrom = async (from, summary) => {
      const created = await original(from, summary);
      if (!crashed) {
        crashed = true;
        throw new Error('function timed out');
      }
      return created;
    };
    expect(await runRollover(deps, seriesId, periodEnds)).toMatchObject({ result: 'failed' });
    expect(await runRollover(deps, seriesId, periodEnds)).toMatchObject({ result: 'done' });
    expect(jira.created).toHaveLength(1);
    expect([...kv.data.keys()].filter((each) => each.startsWith('journal:'))).toEqual([]);
  });

  it('lets rate limits escape so the queue retries the event', async () => {
    const { jira, deps } = await setup();
    jira.children = () => Promise.reject(new RateLimitedError(30));
    await expect(runRollover(deps, seriesId, periodEnds)).rejects.toBeInstanceOf(RateLimitedError);
  });

  it('leaves no failure notice when a rate limit hits mid-plan', async () => {
    const { jira, store, deps } = await setup();
    jira.link = () => Promise.reject(new RateLimitedError(30));
    await expect(runRollover(deps, seriesId, periodEnds)).rejects.toBeInstanceOf(RateLimitedError);
    expect((await loaded(store)).failure).toBeNull();
    expect(jira.comments).toEqual([]);
  });

  it('passes linked issues outside the epic to the model for judgment', async () => {
    const elsewhereReply = JSON.stringify({
      tickets: [{ key: 'TD-2', signals: [{ letter: 'E', evidence: 'Tracked in PAY-42.', relatedKey: 'PAY-42' }] }],
    });
    const { jira, store, llm, deps } = await setup(elsewhereReply);
    const td2 = jira.issuesByKey.get(key('TD-2'));
    if (td2 === undefined) {
      throw new Error('TD-2 missing');
    }
    td2.ticket = { ...td2.ticket, links: [key('PAY-42')] };
    jira.add(child({ key: key('PAY-42'), summary: 'Search latency owned by Payments', updated: dayOf(2025, 2, 1) }), null);
    await runRollover(deps, seriesId, periodEnds);
    expect(llm.calls[0]).toContain('PAY-42');
    const item = (await loaded(store)).record.periods[0]?.cart?.items.find((each) => each.key === 'TD-2');
    expect(item?.reasons).toEqual(
      expect.arrayContaining([{ letter: 'E', source: 'agent', evidence: 'Tracked in PAY-42.', at: key('PAY-42') }]),
    );
  });

  it('keeps moved tickets in the Weeding Report when a close fails partway through moves', async () => {
    const { jira, store, deps } = await setup();
    await runRollover(deps, seriesId, periodEnds);
    const originalMove = jira.setParent.bind(jira);
    let moved = 0;
    jira.setParent = async (issue, parent) => {
      moved += 1;
      if (moved === 2) {
        throw new Error('interrupted');
      }
      await originalMove(issue, parent);
    };
    expect(await runRollover(deps, seriesId, windowCloses)).toMatchObject({ result: 'failed' });
    jira.setParent = originalMove;
    expect(await runRollover(deps, seriesId, windowCloses)).toMatchObject({ result: 'done' });
    const stored = await store.loadReport(seriesId, q4);
    expect(stored?.report.rolledOver.map((each) => each.key)).toEqual(['TD-1', 'TD-2', 'TD-3']);
    const reportComment = jira.comments.at(-1);
    expect(reportComment && plainText(reportComment.body)).toContain('Rolled over 3');
  });

  it('does not duplicate issue links when retrying after close fails', async () => {
    const { jira, store, deps } = await setup();
    await runRollover(deps, seriesId, periodEnds);
    const series = await loaded(store);
    const ops = [
      { kind: 'link-issues' as const, link: 'duplicate' as const, from: key('TD-2'), to: key('TD-3') },
      { kind: 'close-ticket' as const, issue: key('TD-2'), reason: { letter: 'S' as const, source: 'agent' as const, evidence: 'dup', by: key('TD-3') } },
    ];
    jira.noDoneTransition.add(key('TD-2'));
    expect(await executePlan({ jira, store, todayIso: isoOfDay(periodEnds), journal: 'apply:test', notice: false }, series, ops)).toMatchObject({ kind: 'failed' });
    jira.noDoneTransition.delete(key('TD-2'));
    expect(await executePlan({ jira, store, todayIso: isoOfDay(periodEnds), journal: 'apply:test', notice: false }, series, ops)).toMatchObject({ kind: 'done' });
    expect(jira.links.filter((link) => link.kind === 'duplicate' && link.from === key('TD-2'))).toHaveLength(1);
  });

  it('caps and prioritizes LLM context tickets for large epics', async () => {
    const batch = [child({ key: key('TD-1'), summary: 'Webhook retry worker', links: [key('TD-90')] })];
    const pool = Array.from({ length: 120 }, (_, index) =>
      child({
        key: key(`TD-${String(index + 10)}`),
        summary: index === 80 ? 'Unrelated summary' : index === 50 ? 'Webhook retry queue' : `Ticket ${String(index)}`,
        description: 'x'.repeat(1200),
      }),
    );
    const selected = selectContext(batch, pool);
    expect(selected).toHaveLength(maxContextTickets);
    expect(selected[0]?.key).toBe('TD-90');
    expect(selected[1]?.key).toBe('TD-60');
    expect(selected[0]?.description.length).toBeLessThanOrEqual(300);
    const llm = fixedLlm('{"tickets":[]}');
    await judge(llm, batch, pool);
    expect(llm.calls).toHaveLength(1);
  });

  it('rejects stored records that fail validation', async () => {
    const { kv, deps } = await setup();
    kv.data.set(`series:${seriesId}`, { id: seriesId });
    await expect(runRollover(deps, seriesId, periodEnds)).rejects.toThrow('Stored record failed validation');
  });
});
