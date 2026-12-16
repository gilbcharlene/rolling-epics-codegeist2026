import { doc, paragraph, text, type AdfDoc } from '../core/adf';
import { seedAge, seedEpicDescription, seedEpicSummary, seedTickets, type SeedType } from '../core/seed';
import type { Day, IssueKey } from '../core/types';
import type { IssueTypeRef, JiraPort, SeedPort, StorePort } from './ports';

export type SeedResult =
  | { readonly kind: 'seeded'; readonly epic: IssueKey; readonly count: number }
  | { readonly kind: 'failed'; readonly message: string };

const adfOf = (description: string): AdfDoc | null =>
  description.trim() === '' ? null : doc(...description.split('\n\n').map((part) => paragraph(text(part))));

const typeFor = (types: readonly IssueTypeRef[], wanted: SeedType | 'Epic'): IssueTypeRef | undefined =>
  types.find((each) => !each.subtask && each.name === wanted) ??
  (wanted === 'Epic' ? undefined : types.find((each) => !each.subtask && each.name === 'Task'));

export const seedBacklog = async (
  jira: SeedPort & Pick<JiraPort, 'link' | 'close'>,
  store: StorePort,
  project: string,
  today: Day,
): Promise<SeedResult> => {
  const types = await jira.issueTypes(project);
  const epicType = typeFor(types, 'Epic');
  if (epicType === undefined) {
    return { kind: 'failed', message: `${project} has no Epic work type.` };
  }
  const missing = seedTickets.filter((seed) => typeFor(types, seed.type) === undefined);
  if (missing.length > 0) {
    return { kind: 'failed', message: `${project} has no Task work type.` };
  }
  const [epic] = await jira.createIssues([
    { project, typeId: epicType.id, summary: seedEpicSummary, description: adfOf(seedEpicDescription), priority: null, parent: null },
  ]);
  if (epic === undefined) {
    return { kind: 'failed', message: 'The epic was not created.' };
  }
  const keys = await jira.createIssues(
    seedTickets.map((seed) => ({
      project,
      typeId: typeFor(types, seed.type)?.id ?? epicType.id,
      summary: seed.summary,
      description: adfOf(seed.description),
      priority: seed.priority,
      parent: epic,
    })),
  );
  const keyOf = new Map(seedTickets.map((seed, index) => [seed.ref, keys[index]] as const));
  for (const seed of seedTickets) {
    const key = keyOf.get(seed.ref);
    const target = seed.duplicates === null ? undefined : keyOf.get(seed.duplicates);
    if (key !== undefined && target !== undefined) {
      await jira.link('duplicate', key, target);
    }
  }
  for (const seed of seedTickets) {
    const key = keyOf.get(seed.ref);
    if (key === undefined) {
      continue;
    }
    if (seed.status === 'done') {
      await jira.close(key, { kind: 'status', name: 'Done' });
    } else if (seed.status === 'in-progress') {
      await jira.start(key);
    }
  }
  await store.saveDemoAges(
    new Map(seedTickets.flatMap((seed) => {
      const key = keyOf.get(seed.ref);
      return key === undefined ? [] : [[key, seedAge(seed, today)] as const];
    })),
  );
  return { kind: 'seeded', epic, count: keys.length };
};
