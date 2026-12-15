import { describe, expect, it } from 'vitest';
import { buildCart } from '../../src/core/cart';
import { dayOf, periodIndexOf } from '../../src/core/period';
import { noteOf } from '../../src/core/recommend';
import type { Day, Signal } from '../../src/core/types';
import { child, epicKey, key, q4, quarterly } from './fixtures';

const today = dayOf(2027, 1, 1);
const q3 = periodIndexOf(quarterly, dayOf(2026, 8, 1));

const children = [
  child({ key: key('TD-118'), issueType: 'Bug', summary: 'Login spinner hangs on IE11', created: dayOf(2025, 6, 1), updated: dayOf(2026, 3, 15) }),
  child({ key: key('TD-131'), summary: 'Migrate build to Webpack 4', created: dayOf(2025, 9, 15), updated: dayOf(2026, 11, 20) }),
  child({
    key: key('TD-097'),
    issueType: 'Task',
    summary: 'Clean up stuff in utils',
    description: '',
    estimate: null,
    created: dayOf(2025, 6, 1),
    updated: dayOf(2025, 12, 15),
    lowestPriority: true,
    watchers: 1,
  }),
  child({ key: key('TD-105'), issueType: 'Spike', summary: 'Evaluate GraphQL federation', created: dayOf(2026, 3, 20), updated: dayOf(2026, 7, 15) }),
  child({ key: key('TD-122'), issueType: 'Bug', summary: 'Flaky test in payments-service', updated: dayOf(2026, 6, 15), created: dayOf(2026, 1, 10) }),
  child({ key: key('TD-129'), issueType: 'Task', summary: 'Document on-call runbook for search', updated: dayOf(2026, 6, 15), created: dayOf(2026, 1, 10) }),
  child({
    key: key('TD-140'),
    summary: 'Replace moment.js with date-fns',
    description: 'Swap moment.js for date-fns.',
    estimate: null,
    created: dayOf(2026, 6, 15),
    updated: dayOf(2026, 12, 10),
  }),
  child({ key: key('TD-127'), issueType: 'Bug', summary: 'Memory leak in notification worker', updated: dayOf(2026, 6, 15), created: dayOf(2026, 1, 10), watchers: 6, votes: 3 }),
  child({ key: key('TD-133'), summary: 'Add retry to webhook sender', created: dayOf(2026, 4, 1), updated: dayOf(2026, 6, 20), lowestPriority: true, watchers: 1 }),
  child({ key: key('TD-136'), issueType: 'Task', bucket: 'in-progress', summary: 'Upgrade Node 20 → 24 in CI', sprintEnd: dayOf(2027, 1, 9) }),
  child({ key: key('TD-142'), bucket: 'in-progress', summary: 'Migrate build to Vite', updated: dayOf(2026, 12, 30) }),
  child({ key: key('TD-144'), bucket: 'in-progress', summary: 'Split monolith auth module (part 2 of 3)', links: [key('TD-143'), key('TD-146')] }),
  child({ key: key('TD-138'), issueType: 'Bug', summary: 'N+1 query on dashboard load', updated: dayOf(2026, 11, 1) }),
  child({ key: key('TD-145'), issueType: 'Task', summary: 'Remove unused feature flags', updated: dayOf(2026, 10, 20) }),
  child({ key: key('TD-150'), issueType: 'Task', summary: 'Rotate TLS certs before expiry', labels: ['keep'], updated: dayOf(2026, 3, 15), created: dayOf(2025, 12, 1) }),
  child({ key: key('TD-149'), summary: 'Define audit log retention', created: dayOf(2026, 11, 5), updated: dayOf(2026, 11, 5) }),
];

const related = [
  child({ key: key('TD-143'), bucket: 'in-progress', parent: key('TD-90') }),
  child({ key: key('TD-146'), bucket: 'in-progress', parent: key('TD-90') }),
];

const agent = (signal: Signal): Signal => signal;

const agentSignals = new Map([
  [key('TD-118'), [agent({ letter: 'M', source: 'agent', evidence: 'IE11 support was dropped in Q2' })]],
  [key('TD-131'), [agent({ letter: 'S', source: 'agent', evidence: 'same goal as TD-142, which has more detail', by: key('TD-142') })]],
  [key('TD-122'), [agent({ letter: 'E', source: 'agent', evidence: 'payments-service belongs to the Payments team', at: key('PAY-31') })]],
  [key('TD-129'), [agent({ letter: 'S', source: 'agent', evidence: 'covered by OPS-88, completed in November', by: key('OPS-88') })]],
]);

const cart = buildCart({
  cadence: quarterly,
  period: q4,
  epic: epicKey,
  today,
  windowCloses: (today + 14) as Day,
  overrides: {},
  children,
  related,
  history: new Map([[key('TD-133'), { count: 1, last: q3 }]]),
  agentSignals,
});

const rows = cart.items.map((item) => ({
  key: item.key,
  recommended: item.recommended.kind === 'weed' ? `weed ${item.recommended.reason.letter}` : item.recommended.kind,
  letters: item.reasons.map((signal) => signal.letter).join(''),
  note: [noteOf(item), ...item.evidence].filter((part) => part !== '').join(' '),
}));

describe('the prototype Weeding Cart', () => {
  it('recommends what the prototype recommends', () => {
    expect(rows).toEqual([
      { key: 'TD-118', recommended: 'weed M', letters: 'MI', note: '' },
      { key: 'TD-131', recommended: 'weed S', letters: 'S', note: '' },
      { key: 'TD-097', recommended: 'weed I', letters: 'UTI', note: '' },
      { key: 'TD-105', recommended: 'weed I', letters: 'I', note: '' },
      { key: 'TD-122', recommended: 'weed E', letters: 'IE', note: '' },
      { key: 'TD-129', recommended: 'weed S', letters: 'SI', note: '' },
      { key: 'TD-140', recommended: 'roll-over', letters: '', note: '' },
      { key: 'TD-127', recommended: 'roll-over', letters: '', note: 'Still wanted: 6 watchers, 3 votes.' },
      { key: 'TD-133', recommended: 'weed I', letters: 'TI', note: 'Already rolled over once, at Q3 2026, with no progress since.' },
      { key: 'TD-136', recommended: 'stay', letters: '', note: 'In a sprint ending Jan 9, 2027.' },
      { key: 'TD-142', recommended: 'roll-over', letters: '', note: 'Active work.' },
      { key: 'TD-144', recommended: 'roll-over', letters: '', note: 'Linked work is active (TD-143, TD-146).' },
      { key: 'TD-138', recommended: 'roll-over', letters: '', note: '' },
      { key: 'TD-145', recommended: 'roll-over', letters: '', note: '' },
      { key: 'TD-150', recommended: 'roll-over', letters: 'I', note: 'Labeled keep.' },
      { key: 'TD-149', recommended: 'roll-over', letters: '', note: 'Created this period.' },
    ]);
  });

  it('matches the prototype filter counts', () => {
    const count = (kind: string): number => cart.items.filter((item) => item.recommended.kind === kind).length;
    expect([cart.items.length, count('weed'), count('roll-over'), count('stay')]).toEqual([16, 7, 8, 1]);
  });
});
