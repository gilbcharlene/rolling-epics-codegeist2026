import type { Child, PeriodRecord, PlanOp, RolloverCount, SeriesRecord } from './record';
import type { RolloverSnapshot } from './rollover';
import { assertNever, toIssueKey, type IssueKey, type PeriodIndex } from './types';

export const simulatedEpicKey = (period: PeriodIndex): IssueKey => {
  const key = toIssueKey(`SIM-${String(Math.abs(period) + 1)}`);
  if (key === null) {
    throw new Error('Invalid simulated key');
  }
  return key;
};

const updatePeriod = (record: SeriesRecord, period: PeriodIndex, change: (each: PeriodRecord) => PeriodRecord): SeriesRecord => ({
  ...record,
  periods: record.periods.map((each) => (each.period === period ? change(each) : each)),
});

const updateChild = (children: readonly Child[], key: IssueKey, change: (child: Child) => Child): readonly Child[] =>
  children.map((child) => (child.key === key ? change(child) : child));

const countRollover = (rollovers: readonly RolloverCount[], key: IssueKey, from: PeriodIndex): readonly RolloverCount[] => {
  const current = rollovers.find((each) => each.key === key);
  const updated: RolloverCount = { key, count: (current?.count ?? 0) + 1, last: from };
  return current === undefined ? [...rollovers, updated] : rollovers.map((each) => (each.key === key ? updated : each));
};

const step = (snapshot: RolloverSnapshot, op: PlanOp): RolloverSnapshot => {
  const { record } = snapshot;
  switch (op.kind) {
    case 'create-epic': {
      const created: PeriodRecord = {
        period: op.period,
        epic: simulatedEpicKey(op.period),
        chained: false,
        cart: null,
        decisions: [],
        milestones: [],
      };
      return { ...snapshot, record: { ...record, periods: [...record.periods, created] } };
    }
    case 'link-epics':
      return { ...snapshot, record: updatePeriod(record, op.earlier, (each) => ({ ...each, chained: true })) };
    case 'store-cart':
      return { ...snapshot, record: updatePeriod(record, op.cart.period, (each) => ({ ...each, cart: op.cart })) };
    case 'comment':
    case 'close-epic':
    case 'store-report':
      return snapshot;
    case 'add-label':
      return {
        ...snapshot,
        children: updateChild(snapshot.children, op.issue, (child) => ({ ...child, labels: [...child.labels, op.label] })),
      };
    case 'link-issues':
      return {
        ...snapshot,
        children: updateChild(snapshot.children, op.from, (child) => ({
          ...child,
          links: [...child.links, op.to],
          duplicates: op.link === 'duplicate' ? [...child.duplicates, op.to] : child.duplicates,
        })),
      };
    case 'move': {
      const target = record.periods.find((each) => each.period === op.to);
      if (target === undefined) {
        throw new Error('Move to a period with no epic');
      }
      return {
        ...snapshot,
        record: { ...record, rollovers: countRollover(record.rollovers, op.issue, op.from) },
        children: updateChild(snapshot.children, op.issue, (child) => ({ ...child, parent: target.epic })),
      };
    }
    case 'close-ticket':
      return { ...snapshot, children: updateChild(snapshot.children, op.issue, (child) => ({ ...child, bucket: 'done' })) };
    case 'record-decision':
      return {
        ...snapshot,
        record: updatePeriod(record, op.period, (each) => ({ ...each, decisions: [...each.decisions, op.decision] })),
      };
    case 'mark':
      return {
        ...snapshot,
        record: updatePeriod(record, op.period, (each) => ({ ...each, milestones: [...each.milestones, op.milestone] })),
      };
    default:
      return assertNever(op);
  }
};

export const simulate = (snapshot: RolloverSnapshot, ops: readonly PlanOp[]): RolloverSnapshot => ops.reduce(step, snapshot);
