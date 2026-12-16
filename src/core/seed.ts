import type { Day } from './types';

export type SeedType = 'Story' | 'Task' | 'Bug';
export type SeedStatus = 'to-do' | 'in-progress' | 'done';
export type SeedPriority = 'Lowest' | 'Low' | 'Medium' | 'High';

export type SeedTicket = {
  readonly ref: string;
  readonly summary: string;
  readonly description: string;
  readonly type: SeedType;
  readonly priority: SeedPriority;
  readonly status: SeedStatus;
  readonly createdDaysAgo: number;
  readonly updatedDaysAgo: number;
  readonly duplicates: string | null;
};

export const seedEpicSummary = 'Tech Debt';

export const seedEpicDescription = 'Maintenance work that keeps the platform healthy. Rolled over each quarter and weeded with MUSTIE.';

const ticket = (fields: Omit<SeedTicket, 'duplicates'> & { readonly duplicates?: string }): SeedTicket => ({
  ...fields,
  duplicates: fields.duplicates ?? null,
});

const criteria = (text: string): string => `${text}\n\nAcceptance criteria: ${text.split('.')[0] ?? text}.`;

export const seedTickets: readonly SeedTicket[] = [
  ticket({ ref: 'certs', summary: 'Rotate staging certificates', description: criteria('Rotate the staging TLS certificates before they expire. Update the secret store.'), type: 'Task', priority: 'High', status: 'done', createdDaysAgo: 80, updatedDaysAgo: 20 }),
  ticket({ ref: 'lint', summary: 'Add lint rule against inline comments', description: criteria('Enforce the no-comments rule in CI.'), type: 'Task', priority: 'Medium', status: 'done', createdDaysAgo: 60, updatedDaysAgo: 30 }),
  ticket({ ref: 'flags', summary: 'Remove expired feature flags', description: criteria('Delete the six flags that have been fully rolled out since spring.'), type: 'Task', priority: 'Medium', status: 'done', createdDaysAgo: 120, updatedDaysAgo: 40 }),
  ticket({ ref: 'pg', summary: 'Upgrade Postgres client library', description: criteria('Move to the current major version of the Postgres driver.'), type: 'Task', priority: 'Medium', status: 'done', createdDaysAgo: 90, updatedDaysAgo: 25 }),
  ticket({ ref: 'runbook', summary: 'Write the on-call runbook for payments', description: criteria('Document alerts, dashboards and escalation for the payments service.'), type: 'Story', priority: 'High', status: 'done', createdDaysAgo: 70, updatedDaysAgo: 15 }),
  ticket({ ref: 'auth', summary: 'Migrate auth middleware to the new session store', description: criteria('Move session handling to the shared session store. Keep login behavior unchanged.'), type: 'Story', priority: 'High', status: 'in-progress', createdDaysAgo: 45, updatedDaysAgo: 2 }),
  ticket({ ref: 'webhooks', summary: 'Retire the v1 webhook endpoints', description: criteria('Remove the v1 webhook endpoints, their table and their docs. Customers moved to v2 in 2025. Notify the two remaining integrators first.'), type: 'Story', priority: 'High', status: 'to-do', createdDaysAgo: 300, updatedDaysAgo: 12 }),
  ticket({ ref: 'v1hooks', summary: 'Remove v1 webhooks', description: 'Get rid of the old webhooks.', type: 'Task', priority: 'Medium', status: 'to-do', createdDaysAgo: 420, updatedDaysAgo: 330, duplicates: 'webhooks' }),
  ticket({ ref: 'hooktable', summary: 'Drop the legacy webhook table', description: 'Drop webhook_v1 once the endpoints are gone.', type: 'Task', priority: 'Low', status: 'to-do', createdDaysAgo: 400, updatedDaysAgo: 300, duplicates: 'webhooks' }),
  ticket({ ref: 'reindex', summary: 'Search reindex job times out', description: 'The nightly reindex times out after 2 hours. The Search team owns the indexer and is rebuilding it this quarter (SEARCH-412).', type: 'Bug', priority: 'Medium', status: 'to-do', createdDaysAgo: 260, updatedDaysAgo: 200 }),
  ticket({ ref: 'retry', summary: 'Refactor retry helper', description: 'Make the retry helper nicer.', type: 'Task', priority: 'Low', status: 'to-do', createdDaysAgo: 240, updatedDaysAgo: 230 }),
  ticket({ ref: 'node18', summary: 'Upgrade services to Node 18', description: criteria('Move all services from Node 16 to Node 18 before Node 16 reaches end of life.'), type: 'Story', priority: 'Medium', status: 'to-do', createdDaysAgo: 900, updatedDaysAgo: 700 }),
  ticket({ ref: 'ci', summary: 'Fix things in CI', description: '', type: 'Task', priority: 'Medium', status: 'to-do', createdDaysAgo: 210, updatedDaysAgo: 205 }),
  ticket({ ref: 'cache', summary: 'Investigate the memcached layer hit rate', description: criteria('Find out why the memcached layer hit rate dropped. The memcached layer was removed in the 2025 platform migration.'), type: 'Story', priority: 'Medium', status: 'to-do', createdDaysAgo: 600, updatedDaysAgo: 500 }),
  ticket({ ref: 'badges', summary: 'Tidy README badges', description: 'Some badges in the README are out of date.', type: 'Task', priority: 'Lowest', status: 'to-do', createdDaysAgo: 330, updatedDaysAgo: 320 }),
  ticket({ ref: 'digest', summary: 'Pin base image digests', description: criteria('Pin every Dockerfile base image to a digest so builds are reproducible.'), type: 'Task', priority: 'High', status: 'to-do', createdDaysAgo: 30, updatedDaysAgo: 6 }),
  ticket({ ref: 'payretry', summary: 'Add retries to the payment webhook consumer', description: criteria('Retry failed payment webhooks with backoff, up to five times, then alert.'), type: 'Story', priority: 'High', status: 'to-do', createdDaysAgo: 25, updatedDaysAgo: 4 }),
  ticket({ ref: 'flaky', summary: 'Checkout integration test is flaky', description: criteria('The checkout integration test fails about one run in ten on CI.'), type: 'Bug', priority: 'Medium', status: 'to-do', createdDaysAgo: 150, updatedDaysAgo: 120 }),
  ticket({ ref: 'moment', summary: 'Replace moment.js with date-fns', description: criteria('Replace moment.js in the web app to cut 60 KB from the bundle.'), type: 'Story', priority: 'Medium', status: 'to-do', createdDaysAgo: 500, updatedDaysAgo: 410 }),
  ticket({ ref: 's3', summary: 'Clean up unused S3 buckets', description: criteria('Delete the buckets left over from the 2023 analytics pilot.'), type: 'Task', priority: 'Low', status: 'to-do', createdDaysAgo: 640, updatedDaysAgo: 600 }),
  ticket({ ref: 'billing', summary: 'Remove dead code in billing', description: 'stuff', type: 'Task', priority: 'Medium', status: 'to-do', createdDaysAgo: 280, updatedDaysAgo: 270 }),
];

export type SeedAge = { readonly created: Day; readonly updated: Day };

export const seedAge = (seed: SeedTicket, today: Day): SeedAge => ({
  created: (today - seed.createdDaysAgo) as Day,
  updated: (today - seed.updatedDaysAgo) as Day,
});

export type DemoAges = ReadonlyMap<string, SeedAge>;

export const noDemoAges: DemoAges = new Map();

export const withDemoAges = <T extends { readonly key: string; readonly created: Day; readonly updated: Day }>(items: readonly T[], ages: DemoAges): readonly T[] =>
  ages.size === 0
    ? items
    : items.map((item) => {
        const age = ages.get(item.key);
        return age === undefined ? item : { ...item, created: age.created, updated: age.updated };
      });
