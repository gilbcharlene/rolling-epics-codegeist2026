import { describe, expect, it } from 'vitest';
import { toIssueKey } from '../../src/core/types';
import { ForgeJira, type JiraResponse, type Requester } from '../../src/shell/jira';

const ok = (body: unknown): JiraResponse => ({
  status: 200,
  ok: true,
  headers: { get: () => null },
  text: () => Promise.resolve(body === null ? '' : JSON.stringify(body)),
});

const status = (code: number): JiraResponse => ({
  status: code,
  ok: false,
  headers: { get: () => null },
  text: () => Promise.resolve(''),
});

const mustKey = (value: string) => {
  const key = toIssueKey(value);
  if (key === null) {
    throw new Error(`Invalid key: ${value}`);
  }
  return key;
};

describe('ForgeJira hardening', () => {
  it('closes tickets even when transition allowedValues use value instead of name', async () => {
    const calls: { url: string; body?: string }[] = [];
    const request: Requester = (path, init) => {
      calls.push({ url: path.value, ...(init.body === undefined ? {} : { body: init.body }) });
      if (init.method === 'GET' && path.value.includes('fields=status')) {
        return Promise.resolve(ok({ fields: { status: { statusCategory: { key: 'new' } } } }));
      }
      if (init.method === 'GET' && path.value.includes('/transitions')) {
        return Promise.resolve(
          ok({
            transitions: [
              {
                id: '31',
                name: 'Done',
                to: { name: 'Done', statusCategory: { key: 'done' } },
                fields: {
                  customfield_10099: { allowedValues: [{ id: '1', value: 'Option A' }] },
                  resolution: { allowedValues: [{ id: '10001', name: "Won't Do" }] },
                },
              },
            ],
          }),
        );
      }
      return Promise.resolve(ok(null));
    };
    const jira = new ForgeJira(request);
    expect(await jira.close(mustKey('TD-1'), { kind: 'wont-do' })).toBe('closed');
    expect(calls.at(-1)?.body).toBe(JSON.stringify({ transition: { id: '31' }, fields: { resolution: { id: '10001' } } }));
  });

  it('matches epic summaries exactly without summary ~ and pages past 20 epics', async () => {
    const jqls: string[] = [];
    const request: Requester = (_path, init) => {
      const body = JSON.parse(init.body ?? '{}') as { jql?: string; nextPageToken?: string };
      jqls.push(body.jql ?? '');
      if (body.nextPageToken === undefined) {
        return Promise.resolve(ok({ issues: [{ key: 'TD-1', fields: { summary: 'Other' } }], nextPageToken: 'p2' }));
      }
      return Promise.resolve(ok({ issues: [{ key: 'TD-2', fields: { summary: 'Tech Debt — Q1 2027' } }] }));
    };
    const jira = new ForgeJira(request);
    expect(await jira.findEpic('TD', 'Tech Debt — Q1 2027')).toBe('TD-2');
    expect(jqls[0]).not.toContain('summary ~');
  });

  it('falls back past rejected optional fields when creating the next epic', async () => {
    const payloads: Record<string, unknown>[] = [];
    const request: Requester = (path, init) => {
      if (init.method === 'GET') {
        return Promise.resolve(
          ok({
            fields: {
              project: { id: '1' },
              issuetype: { id: '10000' },
              assignee: { accountId: 'u-old' },
              reporter: { accountId: 'u-rep' },
              components: [{ id: 'c1' }],
              labels: ['tech-debt'],
              fixVersions: [{ id: 'v-archived' }],
            },
          }),
        );
      }
      if (path.value === '/rest/api/3/issue') {
        const parsed = JSON.parse(init.body ?? '{}') as { fields: Record<string, unknown> };
        payloads.push(parsed.fields);
        if (payloads.length < 3) {
          return Promise.resolve(status(400));
        }
        return Promise.resolve(ok({ key: 'TD-99' }));
      }
      return Promise.resolve(status(404));
    };
    const jira = new ForgeJira(request);
    expect(await jira.createEpicFrom(mustKey('TD-1'), 'Tech Debt — Q1 2027')).toBe('TD-99');
    expect(payloads).toHaveLength(3);
    expect(payloads[0]).toHaveProperty('reporter');
    expect(payloads[1]).not.toHaveProperty('reporter');
    expect(payloads[1]).toHaveProperty('fixVersions');
    expect(payloads[2]).not.toHaveProperty('fixVersions');
    expect(payloads[2]).toHaveProperty('labels', ['tech-debt']);
  });

  it('queries each epic separately without ORDER BY Rank', async () => {
    const jqls: string[] = [];
    const request: Requester = (path, init) => {
      if (path.value === '/rest/api/3/field') {
        return Promise.resolve(ok([]));
      }
      const parsed = JSON.parse(init.body ?? '{}') as { jql?: string };
      jqls.push(parsed.jql ?? '');
      return Promise.resolve(ok({ issues: [] }));
    };
    const jira = new ForgeJira(request);
    await jira.children([mustKey('TD-1'), mustKey('TD-2')], 'UTC');
    expect(jqls.toSorted()).toEqual(['parent = TD-1', 'parent = TD-2']);
  });

  it('checks EDIT_ISSUES permission and treats 403/404 as false', async () => {
    const allow = new ForgeJira(() => Promise.resolve(ok({ permissions: { EDIT_ISSUES: { havePermission: true } } })));
    const deny = new ForgeJira(() => Promise.resolve(status(403)));
    expect(await allow.canEdit(mustKey('TD-1'))).toBe(true);
    expect(await deny.canEdit(mustKey('TD-1'))).toBe(false);
  });
});
