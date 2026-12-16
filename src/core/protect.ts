import { periodIndexOf } from './period';
import type { Cadence, IssueKey, NonEmpty, PeriodIndex, Ticket } from './types';

export type Protection =
  | { readonly kind: 'keep-label' }
  | { readonly kind: 'new' }
  | { readonly kind: 'active-links'; readonly keys: NonEmpty<IssueKey> };

export type ProtectContext = {
  readonly cadence: Cadence;
  readonly reviewed: PeriodIndex;
  readonly snapshot: ReadonlyMap<IssueKey, Ticket>;
};

export const keepLabel = 'keep';

const isActive = (ticket: Ticket, context: ProtectContext): boolean =>
  ticket.bucket === 'in-progress' || periodIndexOf(context.cadence, ticket.updated) >= context.reviewed;

export const protectionOf = (ticket: Ticket, context: ProtectContext): Protection | null => {
  if (ticket.labels.some((label) => label.toLowerCase() === keepLabel)) {
    return { kind: 'keep-label' };
  }
  if (periodIndexOf(context.cadence, ticket.created) >= context.reviewed) {
    return { kind: 'new' };
  }
  const active = ticket.links.filter((key) => {
    const linked = context.snapshot.get(key);
    return key !== ticket.key && !ticket.duplicates.includes(key) && linked !== undefined && isActive(linked, context);
  });
  const [first, ...rest] = active;
  return first === undefined ? null : { kind: 'active-links', keys: [first, ...rest] };
};
