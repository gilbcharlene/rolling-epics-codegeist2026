import { noDemoAges } from '../../src/core/seed';
import { describe, expect, it } from 'vitest';
import { plainText } from '../../src/core/adf';
import { dayOf, defaultNamingPattern } from '../../src/core/period';
import { defaultSetupForm } from '../../src/core/setup';
import type { IssueKey } from '../../src/core/types';
import type { StoredSeries } from '../../src/shell/ports';
import { runRollover } from '../../src/shell/rollover';
import { KvsStore } from '../../src/shell/store';
import { applyChoices, makeRolling, panelView, settingsView, setupInfo, stopRolling, updateSettings, type UiDeps } from '../../src/shell/ui';
import { child, epicKey, key, seriesRecord } from '../core/fixtures';
import { FakeJira, fixedLlm, memoryKeyValue } from './fakes';

const utc = (year: number, month: number, date: number) => Date.UTC(year, month - 1, date, 12);
const approver = 'approver-1';
const siteUrl = 'https://example.atlassian.net';

const fixture = () => {
  const jira = new FakeJira();
  jira.add(child({ key: epicKey, summary: 'Tech Debt', issueType: 'Epic' }), null);
  jira.add(child({ key: key('TD-1'), created: dayOf(2026, 11, 2), updated: dayOf(2026, 12, 20) }), epicKey);
  jira.add(child({ key: key('TD-2'), summary: 'Speed up search', created: dayOf(2025, 1, 6), updated: dayOf(2025, 2, 1) }), epicKey);
  jira.add(child({ key: key('TD-3'), summary: 'Speed up search results', created: dayOf(2025, 1, 6), updated: dayOf(2026, 12, 1), bucket: 'in-progress', sprintEnd: dayOf(2027, 1, 9) }), epicKey);
  const store = new KvsStore(memoryKeyValue());
  const deps = (now: number): UiDeps => ({ jira, store, now, timeZone: 'UTC' });
  return { jira, store, deps };
};

const rolledOver = async () => {
  const setup = fixture();
  const series: StoredSeries = { id: epicKey, timeZone: 'UTC', siteUrl, record: seriesRecord(), failure: null };
  await setup.store.save(series);
  await setup.store.indexEpic(epicKey, epicKey);
  await runRollover({ jira: setup.jira, store: setup.store, llm: fixedLlm('{"tickets":[]}'), now: 0, demoAges: noDemoAges, log: () => undefined }, epicKey, dayOf(2027, 1, 1));
  return setup;
};

describe('making an epic rolling', () => {
  it('previews from the epic, then renames it and saves the series', async () => {
    const { jira, store, deps } = fixture();
    const today = deps(utc(2026, 12, 15));
    expect(await setupInfo(today, epicKey)).toEqual({ kind: 'ready', baseName: 'Tech Debt', today: '2026-12-15', closeStatuses: ['Done', "Won't Do"] });
    const result = await makeRolling(today, { epic: epicKey, form: defaultSetupForm(dayOf(2026, 12, 15)), closeStatus: 'Done', approver, siteUrl });
    expect(result).toEqual({ kind: 'rolling', name: 'Tech Debt — Q4 2026', firstCart: 'Jan 1, 2027', ahead: [] });
    expect(jira.renamed).toEqual([{ issue: epicKey, summary: 'Tech Debt — Q4 2026' }]);
    expect([...jira.panels]).toEqual([epicKey]);
    const saved = await store.load(epicKey);
    expect(saved?.record.config).toMatchObject({ baseName: 'Tech Debt', pattern: defaultNamingPattern, closeStatus: 'Done', reporter: 'reporter-1' });
    expect(await setupInfo(today, epicKey)).toEqual({ kind: 'rolling', name: 'Tech Debt — Q4 2026' });
    expect(await makeRolling(today, { epic: epicKey, form: defaultSetupForm(dayOf(2026, 12, 15)), closeStatus: null, approver, siteUrl })).toEqual({ kind: 'already-rolling' });
  });

  it('checks the form on the server and saves nothing when it is invalid', async () => {
    const { jira, store, deps } = fixture();
    const form = { ...defaultSetupForm(dayOf(2026, 12, 15)), pattern: 'no period' };
    const result = await makeRolling(deps(utc(2026, 12, 15)), { epic: epicKey, form, closeStatus: null, approver, siteUrl });
    expect(result).toEqual({ kind: 'invalid', problems: ['Include {period} in the name.'] });
    expect(jira.renamed).toEqual([]);
    expect(await store.seriesIds()).toEqual([]);
  });

  it('checks edit permission even when the epic summary already matches the period name', async () => {
    const { jira, store, deps } = fixture();
    jira.add(child({ key: epicKey, summary: 'Q4 2026', issueType: 'Epic' }), null);
    jira.readOnly.add(epicKey);
    const form = { ...defaultSetupForm(dayOf(2026, 12, 15)), pattern: '{period}' };
    expect(await makeRolling(deps(utc(2026, 12, 15)), { epic: epicKey, form, closeStatus: null, approver, siteUrl })).toEqual({
      kind: 'failed',
      message: "You don't have permission to change this epic.",
    });
    expect(jira.renamed).toEqual([]);
    expect(await store.seriesIds()).toEqual([]);
  });

  it('saves nothing when the user cannot edit the epic', async () => {
    const { jira, store, deps } = fixture();
    jira.failNext = { method: 'rename', status: 403 };
    const result = await makeRolling(deps(utc(2026, 12, 15)), { epic: epicKey, form: defaultSetupForm(dayOf(2026, 12, 15)), closeStatus: null, approver, siteUrl });
    expect(result).toEqual({ kind: 'failed', message: "You don't have permission to change this epic." });
    expect(await store.seriesIds()).toEqual([]);
  });
});

describe('the Weeding Cart panel', () => {
  it('shows the cart with live statuses, hiding tickets the user cannot browse', async () => {
    const { jira, deps } = await rolledOver();
    jira.hidden.add(key('TD-1'));
    const view = await panelView(deps(utc(2027, 1, 5)), epicKey, siteUrl);
    expect(view).toMatchObject({
      kind: 'rolling',
      cadence: 'Quarterly',
      chain: [
        { epic: epicKey, label: 'Q4 2026', current: true },
        { label: 'Q1 2027', current: false },
      ],
      closed: false,
      nextCartOn: null,
      cart: { closesOn: 'Jan 15, 2027', daysLeft: 10, next: 'Tech Debt — Q1 2027' },
    });
    expect(view.kind === 'rolling' ? view.cart?.rows.map((row) => [row.key, row.status, row.recommended]) : null).toEqual([
      ['TD-2', 'To Do', 'weed'],
      ['TD-3', 'In Progress', 'stay'],
    ]);
  });

  it('says when the next cart is ready on the new epic', async () => {
    const { jira, deps } = await rolledOver();
    const next = jira.created[0] as IssueKey;
    expect(await panelView(deps(utc(2027, 1, 5)), next, siteUrl)).toMatchObject({ kind: 'rolling', cart: null, nextCartOn: 'Apr 1, 2027' });
    expect(await panelView(deps(utc(2027, 1, 5)), key('TD-1'), siteUrl)).toEqual({ kind: 'not-rolling' });
  });

  it('applies decisions as the approver and shows them as applied', async () => {
    const { jira, deps } = await rolledOver();
    const now = deps(utc(2027, 1, 5));
    const next = jira.created[0] as IssueKey;
    const result = await applyChoices(now, epicKey, approver, [
      { key: 'TD-2', choice: 'weed' },
      { key: 'TD-1', choice: 'roll-over' },
      { key: 'TD-3', choice: 'stay' },
    ]);
    expect(result).toEqual({ kind: 'applied', count: 3 });
    expect(jira.issuesByKey.get(key('TD-2'))?.ticket).toMatchObject({ bucket: 'done', labels: ['weeded-irrelevant'] });
    expect(jira.issuesByKey.get(key('TD-1'))?.parent).toBe(next);
    expect(jira.issuesByKey.get(key('TD-3'))?.parent).toBe(epicKey);
    const weedComment = jira.comments.find((each) => each.issue === key('TD-2'));
    expect(weedComment && plainText(weedComment.body)).toContain('Weeded at Q4 2026 rollover');
    expect(weedComment && plainText(weedComment.body)).toContain(`Approved by @${approver}`);
    const view = await panelView(now, epicKey, siteUrl);
    expect(view.kind === 'rolling' ? view.cart?.rows.map((row) => row.applied) : null).toEqual(['roll-over', 'weed', 'stay']);
    expect(await applyChoices(now, epicKey, approver, [{ key: 'TD-2', choice: 'weed' }])).toEqual({
      kind: 'rejected',
      problems: [{ key: 'TD-2', problem: 'already-applied' }],
    });
  });

  it('rejects choices the cart does not allow and changes nothing', async () => {
    const { jira, deps } = await rolledOver();
    const comments = jira.comments.length;
    const result = await applyChoices(deps(utc(2027, 1, 5)), epicKey, approver, [
      { key: 'TD-1', choice: 'stay' },
      { key: 'TD-99', choice: 'weed' },
    ]);
    expect(result).toEqual({ kind: 'rejected', problems: [{ key: 'TD-1', problem: 'not-allowed' }, { key: 'TD-99', problem: 'not-in-cart' }] });
    expect(jira.comments).toHaveLength(comments);
  });

  it('reports a Jira error and keeps decisions applied before it', async () => {
    const { jira, deps } = await rolledOver();
    jira.failNext = { method: 'close', status: 500 };
    const result = await applyChoices(deps(utc(2027, 1, 5)), epicKey, approver, [
      { key: 'TD-1', choice: 'roll-over' },
      { key: 'TD-2', choice: 'weed' },
    ]);
    expect(result).toMatchObject({ kind: 'failed' });
    const view = await panelView(deps(utc(2027, 1, 5)), epicKey, siteUrl);
    expect(view.kind === 'rolling' ? view.cart?.rows.find((row) => row.key === 'TD-1')?.applied : null).toBe('roll-over');
  });
});

describe('settings and stop rolling', () => {
  it('loads and saves editable settings including eligibility overrides and requires edit permission', async () => {
    const { jira, store, deps } = await rolledOver();
    const now = deps(utc(2027, 1, 5));
    const loaded = await settingsView(now, epicKey);
    expect(loaded.kind).toBe('rolling');
    if (loaded.kind !== 'rolling') {
      return;
    }
    const updatedForm = {
      ...loaded.form,
      reviewDays: '21',
      ahead: '2' as const,
      eligibility: loaded.form.eligibility.map((row) => (row.issueType === 'Bug' ? { ...row, maxUntouched: '3' } : row)),
    };
    jira.readOnly.add(epicKey);
    expect(await updateSettings(now, epicKey, updatedForm)).toEqual({
      kind: 'failed',
      message: "You don't have permission to change this epic.",
    });
    jira.readOnly.delete(epicKey);
    expect(await updateSettings(now, epicKey, updatedForm)).toEqual({ kind: 'saved', aheadIncreased: true });
    const saved = await store.load(epicKey);
    expect(saved?.record.config.reviewDays).toBe(21);
    expect(saved?.record.config.ahead).toBe(2);
    expect(saved?.record.config.overrides['bug']?.maxUntouched).toEqual({ kind: 'periods', periods: 3 });
  });

  it('rejects invalid settings without saving', async () => {
    const { store, deps } = await rolledOver();
    const now = deps(utc(2027, 1, 5));
    const loaded = await settingsView(now, epicKey);
    if (loaded.kind !== 'rolling') {
      throw new Error('expected rolling');
    }
    expect(await updateSettings(now, epicKey, { ...loaded.form, pattern: 'no placeholder' })).toEqual({
      kind: 'invalid',
      problems: ['Include {period} in the name.'],
    });
    expect((await store.load(epicKey))?.record.config.pattern).toBe(defaultNamingPattern);
  });

  it('stops rolling only for users with edit permission and keeps history', async () => {
    const { jira, store, deps } = await rolledOver();
    const now = deps(utc(2027, 1, 5));
    jira.readOnly.add(epicKey);
    expect(await stopRolling(now, epicKey)).toEqual({
      kind: 'failed',
      message: "You don't have permission to change this epic.",
    });
    expect((await store.load(epicKey))?.record.config.stopped).toBe(false);
    jira.readOnly.delete(epicKey);
    expect(await stopRolling(now, epicKey)).toEqual({ kind: 'stopped' });
    const saved = await store.load(epicKey);
    expect(saved?.record.config.stopped).toBe(true);
    expect(saved?.record.periods).toHaveLength(2);
  });
});
