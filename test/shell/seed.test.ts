import { describe, expect, it } from 'vitest';
import { dayOf } from '../../src/core/period';
import { noDemoAges, seedTickets } from '../../src/core/seed';
import type { StoredSeries } from '../../src/shell/ports';
import { runRollover } from '../../src/shell/rollover';
import { seedBacklog } from '../../src/shell/seed';
import { KvsStore } from '../../src/shell/store';
import { openPeriod, seriesRecord } from '../core/fixtures';
import { FakeJira, fixedLlm, memoryKeyValue } from './fakes';

const seeded = async () => {
  const jira = new FakeJira();
  const store = new KvsStore(memoryKeyValue());
  const result = await seedBacklog(jira, store, 'TD', dayOf(2026, 12, 15));
  if (result.kind !== 'seeded') {
    throw new Error(result.message);
  }
  const series: StoredSeries = { id: result.epic, timeZone: 'UTC', siteUrl: '', record: seriesRecord({ kind: 'never' }, [openPeriod({ epic: result.epic })]), failure: null };
  await store.save(series);
  await store.indexEpic(result.epic, result.epic);
  return { jira, store, epic: result.epic };
};

const cartOf = async (demo: boolean) => {
  const { jira, store, epic } = await seeded();
  await runRollover(
    { jira, store, llm: fixedLlm('{"tickets":[]}'), now: 0, demoAges: demo ? await store.demoAges() : noDemoAges, log: () => undefined },
    epic,
    dayOf(2027, 1, 1),
  );
  const series = await store.load(epic);
  return { jira, cart: series?.record.periods.find((period) => period.epic === epic)?.cart ?? null };
};

describe('the demo seed', () => {
  it('creates the epic, every ticket under it, the duplicate links and the statuses', async () => {
    const { jira, epic } = await seeded();
    const children = [...jira.issuesByKey.values()].filter((each) => each.parent === epic);
    expect(children).toHaveLength(seedTickets.length);
    expect(children.filter((each) => each.ticket.bucket === 'done')).toHaveLength(5);
    expect(children.filter((each) => each.ticket.bucket === 'in-progress')).toHaveLength(1);
    expect(jira.links.filter((link) => link.kind === 'duplicate')).toHaveLength(2);
  });

  it('finishes an earlier seed that stopped part way instead of creating it again', async () => {
    const jira = new FakeJira();
    const kv = memoryKeyValue();
    const first = await seedBacklog(jira, new KvsStore(kv), 'TD', dayOf(2026, 12, 15));
    if (first.kind !== 'seeded') {
      throw new Error(first.message);
    }
    kv.data.delete('demo-ages');
    const created = jira.created.length;
    const links = jira.links.length;
    const again = await seedBacklog(jira, new KvsStore(kv), 'TD', dayOf(2026, 12, 15));
    expect(again).toEqual(first);
    expect(jira.created.length).toBe(created);
    expect(jira.links.length).toBe(links);
    expect((await new KvsStore(kv).demoAges()).size).toBe(seedTickets.length);
  });

  it('creates only missing children when resuming a partially created seed epic', async () => {
    const jira = new FakeJira();
    const store = new KvsStore(memoryKeyValue());
    const [epic] = await jira.createIssues([{ project: 'TD', typeId: '10000', summary: 'Tech Debt', description: null, priority: null, parent: null }]);
    if (epic === undefined) {
      throw new Error('missing epic');
    }
    const firstSeed = seedTickets[0];
    if (firstSeed === undefined) {
      throw new Error('missing seed ticket');
    }
    await jira.createIssues([{ project: 'TD', typeId: '10002', summary: firstSeed.summary, description: null, priority: null, parent: epic }]);
    const result = await seedBacklog(jira, store, 'TD', dayOf(2026, 12, 15));
    expect(result).toEqual({ kind: 'seeded', epic, count: seedTickets.length });
    const children = [...jira.issuesByKey.values()].filter((each) => each.parent === epic);
    expect(children).toHaveLength(seedTickets.length);
  });

  it('builds a cart of every open ticket, with rule reasons only when the demo ages apply', async () => {
    const aged = await cartOf(true);
    expect(aged.cart?.items).toHaveLength(16);
    const reasons = aged.cart?.items.flatMap((item) => item.reasons.map((reason) => reason.letter)) ?? [];
    expect(new Set(reasons)).toEqual(new Set(['U', 'T', 'I']));
    const weeds = aged.cart?.items.filter((item) => item.recommended.kind === 'weed').map((item) => item.summary) ?? [];
    expect(weeds).toContain('Fix things in CI');
    expect(weeds).not.toContain('Pin base image digests');
    expect(weeds).toContain('Remove v1 webhooks');
    expect(weeds).toContain('Drop the legacy webhook table');
    const fresh = await cartOf(false);
    expect(fresh.cart?.items.flatMap((item) => item.reasons)).toEqual([]);
  });
});

