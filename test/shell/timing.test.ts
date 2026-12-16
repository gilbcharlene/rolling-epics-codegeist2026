import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dayOf } from '../../src/core/period';
import { noDemoAges } from '../../src/core/seed';
import type { IssueKey } from '../../src/core/types';
import { ForgeJira, type Requester } from '../../src/shell/jira';
import type { StoredSeries } from '../../src/shell/ports';
import { runRollover } from '../../src/shell/rollover';
import { KvsStore } from '../../src/shell/store';
import { panelView } from '../../src/shell/ui';
import { child, epicKey, key, seriesRecord } from '../core/fixtures';
import { FakeJira, fixedLlm, memoryKeyValue } from './fakes';

const childCount = 200;
const keys: readonly IssueKey[] = Array.from({ length: childCount }, (_, index) => key(`TD-${String(index + 1)}`));

describe('a 200-child epic (NF-3)', () => {
  it('builds the cart and the panel view well inside the budget', async () => {
    const jira = new FakeJira();
    jira.add(child({ key: epicKey, summary: 'Tech Debt — Q4 2026', issueType: 'Epic' }), null);
    for (const [index, each] of keys.entries()) {
      jira.add(child({ key: each, summary: `Ticket ${String(index)}`, created: dayOf(2025, 1, 6), updated: dayOf(2025, 2, 1) }), epicKey);
    }
    const store = new KvsStore(memoryKeyValue());
    const series: StoredSeries = { id: epicKey, timeZone: 'UTC', siteUrl: '', record: seriesRecord(), failure: null };
    await store.save(series);
    await store.indexEpic(epicKey, epicKey);
    await runRollover({ jira, store, llm: fixedLlm('{"tickets":[]}'), now: 0, demoAges: noDemoAges, log: () => undefined }, epicKey, dayOf(2027, 1, 1));
    const started = performance.now();
    const view = await panelView({ jira, store, now: Date.UTC(2027, 0, 5, 12), timeZone: 'UTC' }, epicKey, '');
    const elapsed = performance.now() - started;
    expect(view.kind === 'rolling' ? view.cart?.rows.length : 0).toBe(childCount);
    expect(elapsed).toBeLessThan(250);
  });

  it('reads 200 statuses in two parallel Jira requests', async () => {
    let inFlight = 0;
    let peak = 0;
    let calls = 0;
    const requester: Requester = async (_path, init) => {
      calls += 1;
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      const { jql } = z.object({ jql: z.string() }).parse(JSON.parse(init.body ?? '{}'));
      const asked = jql.replace(/^key in \(|\)$/g, '').split(', ');
      return { status: 200, ok: true, headers: { get: () => null }, text: () => Promise.resolve(JSON.stringify({ issues: asked.map((each) => ({ key: each, fields: { status: { name: 'To Do' } } })) })) };
    };
    const statuses = await new ForgeJira(requester).statuses(keys);
    expect(statuses.size).toBe(childCount);
    expect(calls).toBe(2);
    expect(peak).toBe(2);
  });
});
