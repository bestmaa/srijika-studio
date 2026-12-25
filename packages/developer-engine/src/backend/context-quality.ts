import type { BackendImpactGraph, ImpactNode } from './impact.js';
import type { ContextEvidence } from './context-evidence.js';
import type { receiptStatus } from './context-delta.js';

interface Match {
  node: ImpactNode;
  path: string[];
  reason: string;
  evidence?: ContextEvidence;
}

export function contextQuality(
  graph: BackendImpactGraph,
  target: ImpactNode,
  matches: Match[],
  depth: number,
  depthLimited: boolean,
  offset: number,
  limit: number,
  filtered = false,
) {
  // Callers can have unresolved inputs outside the direction of traversal.
  const scope = new Set(matches.map((m) => m.node.id));
  scope.add(target.id);
  const inputs = new Set(graph.edges.filter((e) => scope.has(e.from)).map((e) => e.to));
  const gaps = graph.nodes.filter(
    (n) => n.kind === 'uncertain' && (scope.has(n.id) || inputs.has(n.id)),
  );
  const unresolvedImports = gaps.filter((n) => /\bimport\b/i.test(n.label)).length;
  const missingDependencies = gaps.filter((n) =>
    /^Unresolved (?!dynamic\b)|^External handler$/i.test(n.label),
  ).length;
  const restricted = filtered || !!graph.withheld;
  const analysis =
    restricted || gaps.length || depthLimited
      ? ('incomplete' as const)
      : matches.length
        ? ('complete' as const)
        : ('empty' as const);
  const suggestions = new Set<string>();
  function suggest(file: string) {
    if (suggestions.size < 3 && Buffer.byteLength(file) <= 256) suggestions.add(file);
  }
  for (const gap of gaps) suggest(gap.location.file);
  if (depthLimited) {
    for (const item of matches) if (item.path.length === depth) suggest(item.node.location.file);
  }

  return (
    items: Match[],
    evidence: boolean,
    receipt?: Awaited<ReturnType<typeof receiptStatus>>,
  ) => {
    const included = items.length;
    const after = matches.length - offset - included;
    const next = [...suggestions];
    const more = matches[offset + included]?.node.location.file;
    if (more && next.length < 3 && !next.includes(more) && Buffer.byteLength(more) <= 256)
      next.push(more);
    return {
      analysis,
      coverage: { included, reachable: matches.length },
      omitted: {
        before: offset,
        after,
        budget: Math.min(limit, matches.length - offset) - included,
      },
      unresolvedImports,
      missingDependencies,
      ...(restricted && { restricted: true as const }),
      ...(receipt && { receipt }),
      ...(evidence && {
        evidence: items.some(
          (m) =>
            m.evidence?.withheld ||
            (!m.evidence && m.reason.includes('matching property name (inferred)')),
        )
          ? ('unverifiable' as const)
          : items.some((m) => m.evidence?.truncated)
            ? ('truncated' as const)
            : items.some((m) => m.evidence)
              ? ('current' as const)
              : ('none' as const),
      }),
      next,
    };
  };
}
