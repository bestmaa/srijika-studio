import { contextBudgetError, fits } from './context-budget.js';
import { encodeCompactRef, type CompactContextRef } from './context-compact.js';
import { focusCategory, type FocusCandidate, type rankFocus } from './focus-ranking.js';

export type FocusRow = [
  ...CompactContextRef,
  owner: string,
  relation: FocusCandidate['relation'],
  origin: string | null,
  distance: number,
];

function rowFor({ node, owner, relation, origin, path }: FocusCandidate): FocusRow {
  return [
    ...encodeCompactRef({ id: node.id, kind: node.kind, ...node.location }),
    owner,
    relation,
    path.length ? origin : null,
    path.length,
  ];
}

type Category = ReturnType<typeof focusCategory>;

export function packFocus(
  ranked: ReturnType<typeof rankFocus>,
  options: {
    revision: string;
    tokens: number;
    limit: number;
    withheld: number;
    restricted: boolean;
  },
) {
  const { revision, tokens, limit, withheld, restricted } = options;
  const { candidates, traversalLimited } = ranked;
  const items: FocusRow[] = [];
  const remaining = candidates.map((candidate) => {
    const row = rowFor(candidate);
    return {
      candidate,
      row,
      category: focusCategory(candidate),
      bytes: Buffer.byteLength(JSON.stringify(row)),
    };
  });
  const total = candidates.length;
  const coverage = {
    owners: { total: new Set(candidates.map(({ owner }) => owner)).size, included: 0 },
    contracts: {
      total: remaining.filter(({ category }) => category === 'contract').length,
      included: 0,
    },
    tests: { total: remaining.filter(({ category }) => category === 'test').length, included: 0 },
  };
  const result = {
    version: 1 as const,
    layer: 1 as const,
    compact: true as const,
    revision,
    total,
    coverage,
    traversalLimited,
    ...(restricted && { restricted: true as const }),
    omitted: { budget: 0, limit: 0, withheld },
    budget: { tokens, estimatedTokens: 0, bytesPerToken: 3 as const },
    items,
  };
  if (!fits(result, 98304)) throw contextBudgetError(result, 98304);

  const ownerCounts = new Map<string, number>();
  const fileCounts = new Map<string, number>();
  const categoryCounts = new Map<Category, number>();
  const countIncluded = ({ candidate, category }: (typeof remaining)[number]) => {
    ownerCounts.set(candidate.owner, (ownerCounts.get(candidate.owner) ?? 0) + 1);
    fileCounts.set(
      candidate.node.location.file,
      (fileCounts.get(candidate.node.location.file) ?? 0) + 1,
    );
    categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
    coverage.owners.included = ownerCounts.size;
    coverage.tests.included = categoryCounts.get('test') ?? 0;
    coverage.contracts.included = categoryCounts.get('contract') ?? 0;
  };
  function value({ candidate, category, bytes }: (typeof remaining)[number]) {
    const owner = ownerCounts.get(candidate.owner) ?? 0;
    const file = fileCounts.get(candidate.node.location.file) ?? 0;
    const kind = categoryCounts.get(category) ?? 0;
    const diversity = 1 + 0.35 * owner + 0.7 * file + 0.7 * kind;
    return candidate.score / (diversity * (1 + bytes / tokens));
  }

  let skipped = 0;
  while (items.length < limit && remaining.length) {
    const ordered = remaining
      .map((entry, index) => ({ ...entry, index, value: value(entry) }))
      .sort(
        (a, b) =>
          Number(b.candidate.exact) - Number(a.candidate.exact) ||
          b.value - a.value ||
          a.index - b.index,
      );
    const visited = new Set<number>();
    for (const entry of ordered) {
      visited.add(entry.index);
      const { candidate, category, row } = entry;
      const previous = [
        coverage.owners.included,
        coverage.tests.included,
        coverage.contracts.included,
      ] as const;
      if (!ownerCounts.has(candidate.owner)) coverage.owners.included += 1;
      if (category === 'test') coverage.tests.included += 1;
      if (category === 'contract') coverage.contracts.included += 1;
      items.push(row);
      const left = total - items.length;
      result.omitted.budget = left;
      result.omitted.limit = left;
      if (fits(result, 98304)) {
        countIncluded(entry);
        break;
      }
      items.pop();
      [coverage.owners.included, coverage.tests.included, coverage.contracts.included] = previous;
      skipped++;
    }
    let next = 0;
    for (const [index, entry] of remaining.entries()) {
      if (!visited.has(index)) remaining[next++] = entry;
    }
    remaining.length = next;
  }
  result.omitted.budget = skipped;
  result.omitted.limit = remaining.length;
  if (!fits(result, 98304)) throw contextBudgetError(result, 98304);
  return result;
}
