import { describe, expect, it } from 'vitest';
import { ForgeJira, type Requester } from '../../src/shell/jira';
import { showPanelOn } from '../../src/shell/panel';
import { epicKey } from '../core/fixtures';
import { FakeJira } from './fakes';

const panelKey = 'ari:cloud:ecosystem::extension/app-1/env-1/static/rolling-panel';
const flagKey = 'issue.content.panel.customised.flag';

type Call = { readonly method: string; readonly path: string; readonly body: unknown };

const jiraWith = (existing: ReadonlySet<string>) => {
  const calls: Call[] = [];
  const requester: Requester = (path, init) => {
    const { method } = init;
    const target = decodeURIComponent(path.value.split('/properties/')[1] ?? '');
    calls.push({ method, path: target, body: init.body === undefined ? null : (JSON.parse(init.body) as unknown) });
    const found = method !== 'GET' || existing.has(target);
    return Promise.resolve({ status: found ? 200 : 404, ok: found, headers: { get: () => null }, text: () => Promise.resolve(found && method === 'GET' ? '{}' : '') });
  };
  const jira = new ForgeJira(requester, () => Promise.resolve(), () => panelKey);
  return { jira, calls };
};

describe('showing the panel on a rolling epic', () => {
  it('adds the panel and marks the issue panels as customised', async () => {
    const { jira, calls } = jiraWith(new Set());
    expect(await jira.showPanel(epicKey)).toBe('added');
    const writes = calls.filter((call) => call.method === 'PUT');
    expect(writes.map((call) => call.path)).toEqual([flagKey, panelKey]);
    expect(writes[1]?.body).toEqual([expect.objectContaining({ collapsed: false })]);
  });

  it('leaves an epic alone when someone already added or removed the panel', async () => {
    const { jira, calls } = jiraWith(new Set([panelKey, flagKey]));
    expect(await jira.showPanel(epicKey)).toBe('already-set');
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([]);
  });

  it('keeps an existing customised flag', async () => {
    const { jira, calls } = jiraWith(new Set([flagKey]));
    expect(await jira.showPanel(epicKey)).toBe('added');
    expect(calls.filter((call) => call.method === 'PUT').map((call) => call.path)).toEqual([panelKey]);
  });

  it('never stops the caller when Jira refuses', async () => {
    const jira = new FakeJira();
    jira.failNext = { method: 'showPanel', status: 403 };
    expect(await showPanelOn(jira, epicKey)).toBe('failed');
  });
});
