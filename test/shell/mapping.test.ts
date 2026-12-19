import { describe, expect, it } from 'vitest';
import { dayOf } from '../../src/core/period';
import { adfText, fieldIdsOf, toChild, toTicket } from '../../src/shell/mapping';

const ids = { sprint: 'customfield_10020', storyPoints: ['customfield_10016'] };

const raw = {
  key: 'TD-131',
  fields: {
    summary: 'Migrate build to Webpack 4',
    issuetype: { name: 'Story' },
    status: { statusCategory: { key: 'new' } },
    description: {
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Move the build.' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Acceptance criteria: ' }, { type: 'text', text: 'it builds.' }] },
      ],
    },
    created: '2025-09-15T10:00:00.000+0000',
    updated: '2026-12-31T23:30:00.000+0000',
    priority: { name: 'Lowest' },
    votes: { votes: 2 },
    watches: { watchCount: 4 },
    labels: ['build'],
    issuelinks: [{ type: { name: 'Duplicate' }, outwardIssue: { key: 'TD-142' } }, { type: { name: 'Relates' }, inwardIssue: { key: 'OPS-88' } }, {}],
    reporter: { accountId: 'abc', active: false },
    timeoriginalestimate: null,
    parent: { key: 'TD-200' },
    customfield_10016: 5,
    customfield_10020: [
      { state: 'closed', endDate: '2026-12-01T00:00:00.000Z' },
      { state: 'active', endDate: '2027-01-09T07:00:00.000Z' },
    ],
  },
};

describe('mapping Jira issues', () => {
  it('maps the fields the core needs, in the series time zone', () => {
    const mapped = toTicket(raw, ids, 'Pacific/Auckland');
    expect(mapped).toEqual({
      parent: 'TD-200',
      ticket: {
        key: 'TD-131',
        issueType: 'Story',
        bucket: 'not-started',
        summary: 'Migrate build to Webpack 4',
        description: 'Move the build.\nAcceptance criteria: it builds.',
        estimate: 5,
        created: dayOf(2025, 9, 15),
        updated: dayOf(2027, 1, 1),
        lowestPriority: true,
        sprintEnd: dayOf(2027, 1, 9),
        votes: 2,
        watchers: 4,
        labels: ['build'],
        links: ['TD-142', 'OPS-88'],
        duplicates: ['TD-142'],
        reporter: { accountId: 'abc', active: false },
      },
    });
    expect(mapped === null ? null : toChild(mapped)?.parent).toBe('TD-200');
  });

  it('falls back to defaults for missing optional fields', () => {
    const sparse = toTicket(
      { key: 'TD-9', fields: { ...raw.fields, description: null, priority: null, votes: null, watches: null, labels: null, issuelinks: null, reporter: null, parent: null, customfield_10016: null, customfield_10020: null, timeoriginalestimate: 3600 } },
      ids,
      'UTC',
    );
    expect(sparse?.ticket).toMatchObject({ description: '', estimate: 3600, lowestPriority: false, sprintEnd: null, votes: 0, watchers: 0, labels: [], links: [], reporter: { accountId: '', active: true } });
    expect(sparse?.parent).toBeNull();
  });

  it('rejects issues it cannot trust', () => {
    expect(toTicket({ key: 'TD-1' }, ids, 'UTC')).toBeNull();
    expect(toTicket({ ...raw, key: 'not a key' }, ids, 'UTC')).toBeNull();
    expect(toTicket({ ...raw, fields: { ...raw.fields, status: { statusCategory: { key: 'weird' } } } }, ids, 'UTC')).toBeNull();
    expect(toTicket({ ...raw, fields: { ...raw.fields, created: 'yesterday' } }, ids, 'UTC')).toBeNull();
  });

  it('finds the sprint and all story point fields', () => {
    expect(
      fieldIdsOf([
        { id: 'customfield_10020', name: 'Sprint', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
        { id: 'customfield_10016', name: 'Story point estimate' },
        { id: 'customfield_10028', name: 'Story Points' },
        { id: 'summary', name: 'Summary' },
      ]),
    ).toEqual({ sprint: 'customfield_10020', storyPoints: ['customfield_10016', 'customfield_10028'] });
    expect(fieldIdsOf([])).toEqual({ sprint: null, storyPoints: [] });
    const mapped = toTicket(
      { key: 'TD-10', fields: { ...raw.fields, customfield_10016: null, customfield_10028: 8, timeoriginalestimate: 3600 } },
      { sprint: 'customfield_10020', storyPoints: ['customfield_10016', 'customfield_10028'] },
      'UTC',
    );
    expect(mapped?.ticket.estimate).toBe(8);
  });

  it('flattens ADF to text', () => {
    expect(adfText({ type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] }] })).toBe('one\n');
    expect(adfText('nope')).toBe('');
  });
});
