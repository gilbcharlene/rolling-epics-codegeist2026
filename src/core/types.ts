declare const brand: unique symbol;

type Brand<T, B extends string> = T & { readonly [brand]: B };

export type IssueKey = Brand<string, 'IssueKey'>;
export type Day = Brand<number, 'Day'>;
export type PeriodIndex = Brand<number, 'PeriodIndex'>;
export type PositiveInt = Brand<number, 'PositiveInt'>;

export type NonEmpty<T> = readonly [T, ...T[]];

const issueKeyPattern = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

export const toIssueKey = (value: string): IssueKey | null =>
  issueKeyPattern.test(value) ? (value as IssueKey) : null;

export const toDay = (value: number): Day | null => (Number.isSafeInteger(value) ? (value as Day) : null);

export const toPeriodIndex = (value: number): PeriodIndex | null =>
  Number.isSafeInteger(value) ? (value as PeriodIndex) : null;

export const toPositiveInt = (value: number): PositiveInt | null =>
  Number.isSafeInteger(value) && value > 0 ? (value as PositiveInt) : null;

export type CustomUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';

export type Cadence =
  | { readonly kind: 'monthly' }
  | { readonly kind: 'quarterly' }
  | { readonly kind: 'half-yearly' }
  | { readonly kind: 'yearly' }
  | { readonly kind: 'custom'; readonly every: PositiveInt; readonly unit: CustomUnit; readonly start: Day };

export type EndRule =
  | { readonly kind: 'never' }
  | { readonly kind: 'after'; readonly periods: PositiveInt }
  | { readonly kind: 'on'; readonly date: Day };

export type Series = {
  readonly cadence: Cadence;
  readonly first: PeriodIndex;
  readonly ends: EndRule;
};

export type Bucket = 'done' | 'not-started' | 'in-progress';
export type OpenBucket = Exclude<Bucket, 'done'>;

export const bucketOfStatusCategory = (categoryKey: string): Bucket | null => {
  switch (categoryKey) {
    case 'new':
      return 'not-started';
    case 'indeterminate':
      return 'in-progress';
    case 'done':
      return 'done';
    default:
      return null;
  }
};

export const mustieLetters = ['M', 'U', 'S', 'T', 'I', 'E'] as const;
export type MustieLetter = (typeof mustieLetters)[number];

export const mustieNames: Readonly<Record<MustieLetter, string>> = {
  M: 'Misleading',
  U: 'Ugly',
  S: 'Superseded',
  T: 'Trivial',
  I: 'Irrelevant',
  E: 'Elsewhere',
};

export type SignalSource = 'rule' | 'agent';

export type Signal =
  | { readonly letter: 'M' | 'U' | 'T' | 'I'; readonly source: SignalSource; readonly evidence: string }
  | { readonly letter: 'S'; readonly source: SignalSource; readonly evidence: string; readonly by: IssueKey }
  | { readonly letter: 'E'; readonly source: SignalSource; readonly evidence: string; readonly at: IssueKey };

export type RollOver = { readonly kind: 'roll-over' };
export type Stay = { readonly kind: 'stay' };
export type ReviewerReason =
  | { readonly letter: 'M' | 'U' | 'T' | 'I'; readonly source: 'reviewer' }
  | { readonly letter: 'S'; readonly source: 'reviewer'; readonly by?: IssueKey }
  | { readonly letter: 'E'; readonly source: 'reviewer'; readonly at?: IssueKey };
export type WeedReason = Signal | ReviewerReason;

export type Weed = { readonly kind: 'weed'; readonly reason: WeedReason };

export type NotStartedDecision = RollOver | Weed;
export type InProgressDecision = RollOver | Stay | Weed;

export type Reporter = { readonly accountId: string; readonly active: boolean };

export type Ticket = {
  readonly key: IssueKey;
  readonly issueType: string;
  readonly bucket: Bucket;
  readonly summary: string;
  readonly description: string;
  readonly estimate: number | null;
  readonly created: Day;
  readonly updated: Day;
  readonly lowestPriority: boolean;
  readonly sprintEnd: Day | null;
  readonly votes: number;
  readonly watchers: number;
  readonly labels: readonly string[];
  readonly links: readonly IssueKey[];
  readonly duplicates: readonly IssueKey[];
  readonly reporter: Reporter;
};

export type OpenTicket = Ticket & { readonly bucket: OpenBucket };

export const isOpen = (ticket: Ticket): ticket is OpenTicket => ticket.bucket !== 'done';

export const assertNever = (value: never): never => {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
};
