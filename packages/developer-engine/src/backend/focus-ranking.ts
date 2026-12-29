import { ownerOf } from './context.js';
import {
  compareText,
  type BackendImpactGraph,
  type ImpactEdge,
  type ImpactNode,
} from './impact.js';

const stopWords = new Set(
  'a an and are at be by can could do find for from how i in is it me of on or should show the to was were what when where which who will with would'.split(
    ' ',
  ),
);

function words(text: string) {
  return (
    text
      .normalize('NFKC')
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  ).flatMap((word) => {
    if (stopWords.has(word)) return [];
    if (/^[a-z]{2,}ies$/.test(word)) return [word.slice(0, -3) + 'y'];
    if (/(?:ch|sh|ss|x|z)es$/.test(word)) return [word.slice(0, -2)];
    if (/^[a-z]{3,}[^sui]s$/.test(word)) return [word.slice(0, -1)];
    return [word];
  });
}

const weights = [3, 2, 1.5, 1.25, 0.8, 0.75];
const seedLimit = 12;
const traversalLimit = 8192;
type Direction = 'caller' | 'uses';

export interface FocusStep {
  id: string;
  edge: ImpactEdge;
}

export interface FocusCandidate {
  node: ImpactNode;
  owner: string;
  score: number;
  exact: boolean;
  origin: string;
  relation: 'match' | Direction;
  path: FocusStep[];
}

function fields(node: ImpactNode, owner: string) {
  const leaf = node.id.split('/').at(-1)!;
  return [node.label, leaf, node.location.file, owner, node.id, node.kind].map(words);
}

function scores(nodes: ImpactNode[], goal: string) {
  const termList = [...new Set(words(goal))];
  const counts = new Map(termList.map((term) => [term, 0]));
  const lengths = weights.map(() => 0);
  const exact = goal.trim().replaceAll('\\', '/');
  const matches = [];
  for (const node of nodes) {
    const owner = ownerOf(node);
    const document = fields(node, owner);
    const seen = new Set<string>();
    const frequencies = document.map((tokens, field) => {
      const matches = new Map<string, number>();
      lengths[field]! += tokens.length;
      for (const term of tokens) {
        if (!counts.has(term)) continue;
        matches.set(term, (matches.get(term) ?? 0) + 1);
        seen.add(term);
      }
      return matches;
    });
    for (const term of seen) counts.set(term, counts.get(term)! + 1);
    const isExact =
      node.id === exact || (node.id.startsWith('file/') && node.location.file === exact);
    if (seen.size || isExact) matches.push({ node, owner, document, frequencies, seen, isExact });
  }

  const average = lengths.map((length) => Math.max(length / nodes.length, 1));
  const idf = new Map(
    [...counts].map(([term, count]) => [
      term,
      Math.log1p((nodes.length - count + 0.5) / (count + 0.5)),
    ]),
  );
  return matches.map(({ node, owner, document, frequencies, seen, isExact }): FocusCandidate => {
    let score = 0;
    for (const term of seen) {
      let frequency = 0;
      for (const [index, weight] of weights.entries()) {
        const normalizedLength = 0.25 + 0.75 * (document[index]!.length / average[index]!);
        frequency += (weight * (frequencies[index]!.get(term) ?? 0)) / normalizedLength;
      }
      score += (idf.get(term)! * frequency * 2.2) / (frequency + 1.2);
    }
    return {
      node,
      owner,
      score: score * (1 + seen.size / Math.max(termList.length, 1)),
      exact: isExact,
      origin: node.id,
      relation: 'match',
      path: [],
    };
  });
}

function byScore(a: FocusCandidate, b: FocusCandidate) {
  return (
    Number(b.exact) - Number(a.exact) ||
    b.score - a.score ||
    a.path.length - b.path.length ||
    compareText(a.node.id, b.node.id)
  );
}

function byEdge(a: ImpactEdge, b: ImpactEdge) {
  return (
    compareText(a.from, b.from) ||
    compareText(a.to, b.to) ||
    compareText(a.location.file, b.location.file) ||
    a.location.line - b.location.line ||
    a.location.column - b.location.column ||
    (a.location.start ?? -1) - (b.location.start ?? -1) ||
    (a.location.end ?? -1) - (b.location.end ?? -1) ||
    compareText(a.reason, b.reason) ||
    compareText(a.provenance ?? '', b.provenance ?? '')
  );
}

export function focusCategory(
  candidate: FocusCandidate,
): FocusCandidate['relation'] | 'test' | 'contract' {
  if (candidate.node.kind === 'test') return 'test';
  if (['contract', 'field', 'resource'].includes(candidate.node.kind)) return 'contract';
  return candidate.relation;
}

export function rankFocus(graph: BackendImpactGraph, goal: string) {
  const matches = scores(graph.nodes, goal).sort(byScore);
  const candidates = new Map(matches.map((match) => [match.node.id, match]));
  if (!matches.length) return { candidates: matches, traversalLimited: false };

  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, ImpactEdge[]>();
  const outgoing = new Map<string, ImpactEdge[]>();
  const append = (index: Map<string, ImpactEdge[]>, key: string, edge: ImpactEdge) => {
    const list = index.get(key);
    if (list) list.push(edge);
    else index.set(key, [edge]);
  };
  for (const edge of graph.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
    append(incoming, edge.to, edge);
    append(outgoing, edge.from, edge);
  }
  for (const adjacency of [incoming, outgoing]) {
    for (const edges of adjacency.values()) edges.sort(byEdge);
  }

  const best = Math.max(matches[0]!.score, 1);
  let traversalLimited = matches.length > seedLimit;
  function walk(
    seed: FocusCandidate,
    relation: Direction,
    adjacency: Map<string, ImpactEdge[]>,
    depth: number,
  ) {
    const queue: { id: string; path: FocusStep[] }[] = [{ id: seed.node.id, path: [] }];
    const visited = new Set([seed.node.id]);
    let examined = 0;
    for (const { id, path } of queue) {
      for (const edge of adjacency.get(id) ?? []) {
        if (++examined > traversalLimit) {
          traversalLimited = true;
          return;
        }
        const next = relation === 'caller' ? edge.from : edge.to;
        if (visited.has(next)) continue;
        if (path.length === depth) {
          traversalLimited = true;
          continue;
        }
        visited.add(next);
        const steps = [...path, { id: next, edge }];
        queue.push({ id: next, path: steps });
        const previous = candidates.get(next);
        if (previous?.exact) continue;
        const node = nodes.get(next)!;
        const strength = node.kind === 'test' && relation === 'caller' ? 0.9 : 0.55;
        const related = ((seed.exact ? best : seed.score) * strength) / steps.length;
        const candidate: FocusCandidate = {
          node,
          owner: previous?.owner ?? ownerOf(node),
          score: related,
          exact: false,
          origin: seed.node.id,
          relation,
          path: steps,
        };
        if (!previous || byScore(candidate, previous) < 0) candidates.set(next, candidate);
        else if (node.kind === 'test' && relation === 'caller' && previous.relation === 'match')
          candidates.set(next, { ...candidate, score: previous.score });
      }
    }
  }

  for (const seed of matches.slice(0, seedLimit)) {
    walk(seed, 'caller', incoming, 3);
    walk(seed, 'uses', outgoing, 2);
  }
  return { candidates: [...candidates.values()].sort(byScore), traversalLimited };
}
