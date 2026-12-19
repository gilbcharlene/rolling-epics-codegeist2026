import { doc, mention, paragraph, text } from './adf';
import { buildCart, type Cart, type CartInput } from './cart';
import { epicName, formatDay, nextPeriod, periodIndexOf, periodLabel, periodRange } from './period';
import {
  decisionFor,
  hasMilestone,
  periodRecord,
  rolloverHistory,
  type Child,
  type PeriodRecord,
  type PlanOp,
  type SeriesRecord,
} from './record';
import { buildReport, reportAdf } from './report';
import { simulate } from './simulate';
import type { Day, IssueKey, PeriodIndex, Signal, Ticket } from './types';

export type RolloverSnapshot = {
  readonly today: Day;
  readonly siteUrl: string;
  readonly record: SeriesRecord;
  readonly children: readonly Child[];
  readonly related: readonly Ticket[];
  readonly agentSignals: ReadonlyMap<IssueKey, readonly Signal[]>;
};

const maxSteps = 10_000;

export const cartInputFor = (snapshot: RolloverSnapshot, period: PeriodRecord): CartInput => {
  const { config } = snapshot.record;
  const { cadence } = config.series;
  return {
    cadence,
    period: period.period,
    epic: period.epic,
    today: snapshot.today,
    windowCloses: (periodRange(cadence, period.period).end + config.reviewDays) as Day,
    overrides: config.overrides,
    children: snapshot.children.filter((child) => child.parent === period.epic),
    related: snapshot.related,
    history: rolloverHistory(snapshot.record),
    agentSignals: snapshot.agentSignals,
  };
};

export const periodsNeedingCart = (snapshot: RolloverSnapshot): readonly PeriodRecord[] =>
  snapshot.record.periods.filter(
    (period) =>
      period.cart === null &&
      !hasMilestone(period, 'closed') &&
      snapshot.today >= periodRange(snapshot.record.config.series.cadence, period.period).end,
  );

const undecidedCount = (period: PeriodRecord, cart: Cart): number =>
  cart.items.filter((item) => decisionFor(period, item.key) === undefined).length;

const notifyOps = (snapshot: RolloverSnapshot, period: PeriodRecord, cart: Cart, nextName: string | null, closes: Day): readonly PlanOp[] => {
  const { config } = snapshot.record;
  const label = periodLabel(config.series.cadence, period.period);
  const weeds = cart.items.filter((item) => item.recommended.kind === 'weed').length;
  const fallback = nextName === null ? 'stays in this epic' : `rolls over to ${nextName}`;
  return [
    {
      kind: 'comment',
      issue: period.epic,
      purpose: 'notify',
      body: doc(
        paragraph(
          mention(config.reporter),
          text(
            ` Weeding Cart for ${label} is ready: ${String(cart.items.length)} tickets, ${String(weeds)} recommended to weed. Review window closes ${formatDay(closes)}. Anything you don't decide ${fallback}.`,
          ),
        ),
      ),
    },
    { kind: 'mark', period: period.period, milestone: 'notified' },
  ];
};

const remindOps = (snapshot: RolloverSnapshot, period: PeriodRecord, cart: Cart, closes: Day): readonly PlanOp[] => {
  const { config } = snapshot.record;
  const label = periodLabel(config.series.cadence, period.period);
  return [
    {
      kind: 'comment',
      issue: period.epic,
      purpose: 'remind',
      body: doc(
        paragraph(
          mention(config.reporter),
          text(
            ` ${String(undecidedCount(period, cart))} of ${String(cart.items.length)} tickets in the ${label} Weeding Cart are undecided. Review window closes ${formatDay(closes)}.`,
          ),
        ),
      ),
    },
    { kind: 'mark', period: period.period, milestone: 'reminded' },
  ];
};

const closeOps = (
  snapshot: RolloverSnapshot,
  period: PeriodRecord,
  next: PeriodIndex | null,
  nextName: string | null,
): readonly PlanOp[] => {
  const { cadence } = snapshot.record.config.series;
  const report = buildReport({ cadence, period, children: snapshot.children, nextEpicName: nextName, today: snapshot.today });
  const moves: readonly PlanOp[] =
    next === null
      ? []
      : snapshot.children
          .filter((child) => child.parent === period.epic && child.bucket !== 'done')
          .map((child): PlanOp => ({ kind: 'move', issue: child.key, from: period.period, to: next }));
  return [
    { kind: 'store-report', report },
    ...moves,
    { kind: 'close-epic', period: period.period },
    { kind: 'comment', issue: period.epic, purpose: 'report', body: reportAdf(report, snapshot.siteUrl) },
    { kind: 'mark', period: period.period, milestone: 'closed' },
  ];
};

const planPeriod = (snapshot: RolloverSnapshot, period: PeriodRecord): readonly PlanOp[] => {
  const { config } = snapshot.record;
  if (config.stopped) {
    return [];
  }
  const { cadence } = config.series;
  const end = periodRange(cadence, period.period).end;
  if (snapshot.today < end) {
    return [];
  }
  const next = nextPeriod(config.series, period.period);
  const nextName = next === null ? null : epicName(config.pattern, config.baseName, periodLabel(cadence, next));
  if (next !== null && nextName !== null && periodRecord(snapshot.record, next) === undefined) {
    return [{ kind: 'create-epic', period: next, from: period.epic, summary: nextName }];
  }
  if (next !== null && !period.chained) {
    return [{ kind: 'link-epics', earlier: period.period, later: next }];
  }
  const closes = (end + config.reviewDays) as Day;
  if (period.cart === null) {
    return [
      {
        kind: 'store-cart',
        cart: buildCart(cartInputFor(snapshot, period)),
      },
    ];
  }
  if (!hasMilestone(period, 'notified')) {
    return notifyOps(snapshot, period, period.cart, nextName, closes);
  }
  if (snapshot.today >= closes) {
    return closeOps(snapshot, period, next, nextName);
  }
  const halfway = end + Math.floor(config.reviewDays / 2);
  if (snapshot.today >= halfway && !hasMilestone(period, 'reminded') && undecidedCount(period, period.cart) > 0) {
    return remindOps(snapshot, period, period.cart, closes);
  }
  return [];
};

const aheadOps = (snapshot: RolloverSnapshot): readonly PlanOp[] => {
  const { config } = snapshot.record;
  if (config.stopped || config.ahead === 0) {
    return [];
  }
  const periods = snapshot.record.periods.toSorted((left, right) => left.period - right.period);
  const unlinked = periods.find((period) => {
    const next = nextPeriod(config.series, period.period);
    return !period.chained && next !== null && periodRecord(snapshot.record, next) !== undefined;
  });
  if (unlinked !== undefined) {
    const later = nextPeriod(config.series, unlinked.period);
    return later === null ? [] : [{ kind: 'link-epics', earlier: unlinked.period, later }];
  }
  const last = periods.at(-1);
  const next = last === undefined ? null : nextPeriod(config.series, last.period);
  if (last === undefined || next === null || last.period >= periodIndexOf(config.series.cadence, snapshot.today) + config.ahead) {
    return [];
  }
  const summary = epicName(config.pattern, config.baseName, periodLabel(config.series.cadence, next));
  return [{ kind: 'create-epic', period: next, from: last.epic, summary }];
};

export const planStep = (snapshot: RolloverSnapshot): readonly PlanOp[] => {
  const open = snapshot.record.periods
    .filter((period) => !hasMilestone(period, 'closed'))
    .toSorted((left, right) => left.period - right.period);
  for (const period of open) {
    const ops = planPeriod(snapshot, period);
    if (ops.length > 0) {
      return ops;
    }
  }
  return aheadOps(snapshot);
};

export const planRollover = (snapshot: RolloverSnapshot): readonly PlanOp[] => {
  const plan: PlanOp[] = [];
  let state = snapshot;
  for (let step = 0; step < maxSteps; step += 1) {
    const ops = planStep(state);
    if (ops.length === 0) {
      return plan;
    }
    plan.push(...ops);
    state = simulate(state, ops);
  }
  throw new Error('Rollover plan did not settle');
};
