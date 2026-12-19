import { doc, paragraph, text, type AdfDoc } from '../core/adf';
import { seedAge, seedEpicDescription, seedEpicSummary, seedTickets, type SeedType } from '../core/seed';
import type { Day, IssueKey, Ticket } from '../core/types';
import type { IssueTypeRef, JiraPort, SeedPort, StorePort } from './ports';

export type SeedResult =
  | { readonly kind: 'seeded'; readonly epic: IssueKey; readonly count: number }
  | { readonly kind: 'failed'; readonly message: string };

const adfOf = (description: string): AdfDoc | null =>
  description.trim() === '' ? null : doc(...description.split('\n\n').map((part) => paragraph(text(part))));

const typeFor = (types: readonly IssueTypeRef[], wanted: SeedType | 'Epic'): IssueTypeRef | undefined =>
  types.find((each) => !each.subtask && each.name === wanted) ??
  (wanted === 'Epic' ? undefined : types.find((each) => !each.subtask && each.name === 'Task'));

type SeedJira = SeedPort & Pick<JiraPort, 'link' | 'close' | 'findEpic' | 'children'>;

type Current = { readonly bucket: Ticket['bucket']; readonly duplicates: readonly IssueKey[] };

const finish = async (
  jira: SeedJira,
  store: StorePort,
  keyOf: ReadonlyMap<string, IssueKey>,
  current: ReadonlyMap<IssueKey, Current>,
  today: Day,
): Promise<void> => {
  await store.saveDemoAges(
    new Map(seedTickets.flatMap((seed) => {
      const key = keyOf.get(seed.ref);
      return key === undefined ? [] : [[key, seedAge(seed, today)] as const];
    })),
  );
  await Promise.all(
    seedTickets.flatMap((seed) => {
      const key = keyOf.get(seed.ref);
      const target = seed.duplicates === null ? undefined : keyOf.get(seed.duplicates);
      const linked = key !== undefined && target !== undefined && (current.get(key)?.duplicates ?? []).includes(target);
      return key === undefined || target === undefined || linked ? [] : [jira.link('duplicate', key, target)];
    }),
  );
  await Promise.all(
    seedTickets.flatMap((seed): readonly Promise<unknown>[] => {
      const key = keyOf.get(seed.ref);
      const bucket = key === undefined ? undefined : (current.get(key)?.bucket ?? 'not-started');
      if (key === undefined || bucket === seed.status) {
        return [];
      }
      if (seed.status === 'done') {
        return [jira.close(key, { kind: 'status', name: 'Done' })];
      }
      return seed.status === 'in-progress' && bucket === 'not-started' ? [jira.start(key)] : [];
    }),
  );
};

const unfinishedSeed = async (
  jira: SeedJira,
  store: StorePort,
  project: string,
): Promise<{ readonly epic: IssueKey; readonly keyOf: Map<string, IssueKey>; readonly current: ReadonlyMap<IssueKey, Current> } | null> => {
  const epic = await jira.findEpic(project, seedEpicSummary);
  if (epic === null || (await store.seriesForEpic(epic)) !== null) {
    return null;
  }
  const children = await jira.children([epic], 'UTC');
  const keyOf = new Map(seedTickets.flatMap((seed) => {
    const child = children.find((each) => each.summary === seed.summary);
    return child === undefined ? [] : [[seed.ref, child.key] as const];
  }));
  return { epic, keyOf, current: new Map(children.map((child) => [child.key, { bucket: child.bucket, duplicates: child.duplicates }] as const)) };
};

export const seedBacklog = async (jira: SeedJira, store: StorePort, project: string, today: Day): Promise<SeedResult> => {
  const types = await jira.issueTypes(project);
  const epicType = typeFor(types, 'Epic');
  if (epicType === undefined) {
    return { kind: 'failed', message: `${project} has no Epic work type.` };
  }
  const missingTypes = seedTickets.filter((seed) => typeFor(types, seed.type) === undefined);
  if (missingTypes.length > 0) {
    return { kind: 'failed', message: `${project} has no Task work type.` };
  }
  const resumed = await unfinishedSeed(jira, store, project);
  let epic: IssueKey;
  let keyOf: Map<string, IssueKey>;
  let current: ReadonlyMap<IssueKey, Current>;
  let toCreate = seedTickets;
  if (resumed !== null) {
    epic = resumed.epic;
    keyOf = resumed.keyOf;
    current = resumed.current;
    toCreate = seedTickets.filter((seed) => !keyOf.has(seed.ref));
  } else {
    const [createdEpic] = await jira.createIssues([
      { project, typeId: epicType.id, summary: seedEpicSummary, description: adfOf(seedEpicDescription), priority: null, parent: null },
    ]);
    if (createdEpic === undefined) {
      return { kind: 'failed', message: 'The epic was not created.' };
    }
    epic = createdEpic;
    keyOf = new Map();
    current = new Map();
  }
  if (toCreate.length > 0) {
    const keys = await jira.createIssues(
      toCreate.map((seed) => ({
        project,
        typeId: typeFor(types, seed.type)?.id ?? epicType.id,
        summary: seed.summary,
        description: adfOf(seed.description),
        priority: seed.priority,
        parent: epic,
      })),
    );
    toCreate.forEach((seed, index) => {
      const key = keys[index];
      if (key !== undefined) {
        keyOf.set(seed.ref, key);
      }
    });
  }
  await finish(jira, store, keyOf, current, today);
  return { kind: 'seeded', epic, count: keyOf.size };
};
