import type { Bucket, IssueKey } from './types';

export type MatchScope = 'other-project' | 'same-project' | 'in-cart';

export type MatchCandidate = {
  readonly key: IssueKey;
  readonly project: string;
  readonly summary: string;
  readonly status: string;
  readonly statusCategory: Bucket;
  readonly issueType: string;
  readonly updated: string;
  readonly parent: IssueKey | null;
};

export type RankedMatch = MatchCandidate & {
  readonly scope: MatchScope;
  readonly alreadyLinked: boolean;
  readonly matchedTerms: readonly string[];
  readonly score: number;
};

const stopWords: ReadonlySet<string> = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where', 'what', 'which', 'will', 'would',
  'could', 'should', 'have', 'has', 'had', 'not', 'but', 'are', 'was', 'were', 'been', 'being', 'does', 'did',
  'our', 'your', 'their', 'all', 'any', 'can', 'may', 'its', 'via', 'per', 'out', 'off', 'over', 'under', 'after',
  'before', 'about', 'only', 'also', 'more', 'most', 'some', 'such', 'than', 'then', 'they', 'them', 'there',
  'use', 'used', 'using', 'add', 'fix', 'update', 'remove', 'move', 'make', 'new', 'old', 'bug', 'task', 'story',
  'ticket', 'issue', 'work', 'need', 'needs', 'support', 'allow', 'ensure', 'handle', 'improve', 'refactor',
  'clean', 'cleanup', 'create', 'delete', 'change', 'check', 'run', 'set', 'get', 'show', 'view', 'page',
]);

export const maxMatchTerms = 6;
export const maxMatchResults = 10;

const tokensOf = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !stopWords.has(token));

export const matchTerms = (summary: string): readonly string[] => {
  const unique = [...new Set(tokensOf(summary))];
  return unique.slice(0, maxMatchTerms);
};

export const matchJql = (ticketKey: IssueKey, terms: readonly string[]): string | null => {
  if (terms.length === 0) {
    return null;
  }
  const clauses = terms.map((term) => `summary ~ "${term}"`).join(' OR ');
  return `key != ${ticketKey} AND (${clauses}) ORDER BY updated DESC`;
};

const stem = (token: string): string => {
  if (token.length <= 4) {
    return token;
  }
  if (token.endsWith('ies') && token.length > 5) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.endsWith('ing') && token.length > 6) {
    return token.slice(0, -3);
  }
  if (token.endsWith('ers') && token.length > 6) {
    return token.slice(0, -3);
  }
  if (token.endsWith('es') && token.length > 5 && /(?:s|x|z|ch|sh)es$/.test(token)) {
    return token.slice(0, -2);
  }
  if (token.endsWith('ed') && token.length > 5) {
    return token.slice(0, -2);
  }
  if (token.endsWith('er') && token.length > 5) {
    return token.slice(0, -2);
  }
  if (token.endsWith('s') && !token.endsWith('ss')) {
    return token.slice(0, -1);
  }
  return token;
};

const scopeOf = (candidate: MatchCandidate, project: string, cartKeys: ReadonlySet<IssueKey>): MatchScope => {
  if (cartKeys.has(candidate.key)) {
    return 'in-cart';
  }
  return candidate.project === project ? 'same-project' : 'other-project';
};

export const rankMatches = (
  target: { readonly key: IssueKey; readonly project: string; readonly summary: string; readonly links: readonly IssueKey[] },
  candidates: readonly MatchCandidate[],
  cartKeys: ReadonlySet<IssueKey>,
  limit: number = maxMatchResults,
): readonly RankedMatch[] => {
  const terms = matchTerms(target.summary);
  const linked = new Set(target.links);
  const byKey = new Map<IssueKey, MatchCandidate>();
  for (const candidate of candidates) {
    if (candidate.key !== target.key && !byKey.has(candidate.key)) {
      byKey.set(candidate.key, candidate);
    }
  }
  const ranked: RankedMatch[] = [];
  for (const candidate of byKey.values()) {
    const candidateTokens = new Set(tokensOf(candidate.summary));
    const candidateStems = new Set([...candidateTokens].map(stem));
    const matchedTerms = terms.filter((term) => candidateTokens.has(term) || candidateStems.has(stem(term)));
    const exactCount = matchedTerms.filter((term) => candidateTokens.has(term)).length;
    const alreadyLinked = linked.has(candidate.key);
    const scope = scopeOf(candidate, target.project, cartKeys);
    if (!alreadyLinked && matchedTerms.length === 0) {
      continue;
    }
    const weighted = exactCount + (matchedTerms.length - exactCount) * 0.7;
    const overlap = terms.length === 0 ? 0 : weighted / terms.length;
    const score = (alreadyLinked ? 10 : 0) + (scope === 'other-project' ? 1 : 0) + overlap;
    ranked.push({ ...candidate, scope, alreadyLinked, matchedTerms, score });
  }
  ranked.sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    if (right.updated !== left.updated) {
      return right.updated.localeCompare(left.updated);
    }
    return left.key.localeCompare(right.key);
  });
  return ranked.slice(0, Math.max(0, limit));
};
