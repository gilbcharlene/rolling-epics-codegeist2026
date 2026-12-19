import { choiceLabels, type Choice, type DraftChoice } from './cartview';
import { mustieLetters, mustieNames, toIssueKey, type IssueKey } from './types';

export type DecisionPair = { readonly key: string; readonly choice: DraftChoice; readonly target?: IssueKey };

export type ParsedDecisions =
  | { readonly kind: 'parsed'; readonly pairs: readonly DecisionPair[] }
  | { readonly kind: 'invalid'; readonly problems: readonly string[] };

const choiceWords: Readonly<Record<string, Choice>> = {
  weed: 'weed',
  'roll-over': 'roll-over',
  rollover: 'roll-over',
  'roll over': 'roll-over',
  stay: 'stay',
  keep: 'stay',
};

type ParsedDraft = { readonly choice: DraftChoice; readonly target?: IssueKey };

const targetPattern = /^([a-z]+)(?:[\s:-]+([a-z0-9_]+-[a-z0-9]+))?$/;

const draftOf = (words: string): ParsedDraft | 'bad-target' | undefined => {
  const plain = choiceWords[words];
  if (plain !== undefined) {
    return { choice: plain };
  }
  const match = /^weed[\s-]+(?:as\s+)?(.+)$/.exec(words);
  const tail = match?.[1] === undefined ? null : targetPattern.exec(match[1]);
  if (tail === null) {
    return undefined;
  }
  const letter = mustieLetters.find((each) => mustieNames[each].toLowerCase() === tail[1]);
  if (letter === undefined) {
    return undefined;
  }
  const choice: DraftChoice = `weed:${letter}`;
  if (tail[2] === undefined) {
    return { choice };
  }
  if (letter !== 'S' && letter !== 'E') {
    return 'bad-target';
  }
  const target = toIssueKey(tail[2].toUpperCase());
  return target === null ? 'bad-target' : { choice, target };
};

const keyPattern = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

export const maxDecisions = 10;

const samePair = (left: ParsedDraft, right: ParsedDraft): boolean =>
  left.choice === right.choice && left.target === right.target;

export const parseDecisions = (text: string): ParsedDecisions => {
  const parts = text
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const problems: string[] = [];
  const pairs = new Map<string, ParsedDraft>();
  for (const part of parts) {
    const [rawKey = '', ...rest] = part.split(/[=:]/).map((each) => each.trim());
    const key = rawKey.toUpperCase();
    const parsed = draftOf(rest.join(' ').toLowerCase().replace(/\s+/g, ' '));
    const existing = pairs.get(key);
    if (!keyPattern.test(key)) {
      problems.push(`"${part}" has no valid ticket key.`);
    } else if (parsed === 'bad-target') {
      problems.push(`"${part}" can only link a valid ticket key for superseded or elsewhere.`);
    } else if (parsed === undefined) {
      problems.push(`"${part}" needs weed, weed-<reason>, roll-over or stay.`);
    } else if (parsed.target === key) {
      problems.push(`${key} can't point to itself.`);
    } else if (existing !== undefined && !samePair(existing, parsed)) {
      problems.push(`${key} has two different decisions.`);
    } else {
      pairs.set(key, parsed);
    }
  }
  if (pairs.size === 0 && problems.length === 0) {
    problems.push('No decisions given.');
  }
  if (pairs.size > maxDecisions) {
    problems.push(`At most ${String(maxDecisions)} decisions at a time.`);
  }
  return problems.length > 0
    ? { kind: 'invalid', problems }
    : {
        kind: 'parsed',
        pairs: [...pairs].map(([key, draft]) => ({ key, choice: draft.choice, ...(draft.target === undefined ? {} : { target: draft.target }) })),
      };
};

export type PreviewLine = { readonly key: string; readonly summary: string; readonly choice: Choice; readonly reason: string | null; readonly nextName: string | null };

const effectOf = (line: PreviewLine): string => {
  switch (line.choice) {
    case 'weed':
      return `closes${line.reason === null ? '' : ` as ${line.reason}`}, with a comment and a weeded label`;
    case 'roll-over':
      return line.nextName === null ? 'stays open with a comment (no next epic)' : `moves to ${line.nextName}, with a comment`;
    case 'stay':
      return 'stays in this epic until it finishes';
  }
};

export const previewText = (lines: readonly PreviewLine[]): string => {
  const counts = (['weed', 'roll-over', 'stay'] as const)
    .map((choice) => ({ choice, count: lines.filter((line) => line.choice === choice).length }))
    .filter((each) => each.count > 0)
    .map((each) => `${choiceLabels[each.choice]} ${String(each.count)}`);
  const title = `${counts.join(', ')}?`;
  return [title, ...lines.map((line) => `${line.key} ${line.summary}: ${effectOf(line)}.`)].join('\n');
};
