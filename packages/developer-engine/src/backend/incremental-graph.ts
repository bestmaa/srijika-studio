import type { ImpactPart } from './impact.js';
import type { SourceLink } from './impact-cache.js';

export interface SourceRoute {
  id: string;
  method: string;
  path: string;
  staticAssets?: boolean;
}

export interface SourcePart extends ImpactPart {
  routes: SourceRoute[];
  requests: { id: string; link: SourceLink }[];
}

export interface IncrementalGraphStats {
  reason:
    'initial' | 'unchanged' | 'incremental' | 'configuration' | 'file-set' | 'policy' | 'capacity';
  changed: number;
  invalidated: number;
  rebuilt: number;
  reused: number;
}

export interface GraphSnapshot {
  policy: string;
  configuration: string;
  hashes: Map<string, string>;
  parts: Map<string, string>;
  reverse: Map<string, Set<string>>;
}

function invalidation(
  previous: GraphSnapshot | undefined,
  configuration: string,
  policy: string,
  hashes: Map<string, string>,
) {
  const affected = new Set<string>();
  let fileSet = false;
  for (const [file, hash] of hashes) {
    if (!previous?.hashes.has(file)) fileSet = true;
    if (previous?.hashes.get(file) !== hash) affected.add(file);
  }
  for (const file of previous?.hashes.keys() ?? []) {
    if (hashes.has(file)) continue;
    fileSet = true;
    affected.add(file);
  }
  const changed = affected.size;
  let reason: IncrementalGraphStats['reason'];
  if (!previous) reason = 'initial';
  else if (previous.policy !== policy) reason = 'policy';
  else if (previous.configuration !== configuration) reason = 'configuration';
  else if (fileSet) reason = 'file-set';
  else {
    // A Set visits each transitive importer once, including cycles.
    for (const file of affected)
      for (const parent of previous.reverse.get(file) ?? []) affected.add(parent);
    reason = changed ? 'incremental' : 'unchanged';
    return { affected, changed, reason };
  }
  // Even a previously unresolved or ambiguous import may now have a target.
  for (const file of previous?.hashes.keys() ?? []) affected.add(file);
  return { affected, changed, reason };
}

export function incrementalGraph(
  previous: GraphSnapshot | undefined,
  configuration: string,
  policy: string,
  hashes: Map<string, string>,
  references: number,
) {
  const { affected, changed, reason } = invalidation(previous, configuration, policy, hashes);
  const stats: IncrementalGraphStats = {
    reason,
    changed,
    invalidated: 0,
    rebuilt: 0,
    reused: 0,
  };
  for (const file of previous?.hashes.keys() ?? []) if (affected.has(file)) stats.invalidated++;
  const parts = new Map<string, string>();
  const reverse = new Map<string, Set<string>>();
  let remaining = 8 * 1024 * 1024;
  if (hashes.size > 4096 || references > 16384) stats.reason = 'capacity';

  function depend(file: string, target: string) {
    if (stats.reason === 'capacity') return;
    const parents = reverse.get(target) ?? new Set<string>();
    parents.add(file);
    reverse.set(target, parents);
  }

  return {
    stats,
    depend,
    read(file: string, build: () => SourcePart): SourcePart {
      // Keep private values detached from graph objects handed to callers.
      const saved =
        stats.reason === 'capacity' || affected.has(file) ? undefined : previous?.parts.get(file);
      const result = saved ? (JSON.parse(saved) as SourcePart) : build();
      if (saved) stats.reused++;
      else stats.rebuilt++;
      if (stats.reason !== 'capacity') {
        const encoded = saved ?? JSON.stringify(result);
        remaining -= Buffer.byteLength(file) + Buffer.byteLength(encoded);
        if (remaining < 0) stats.reason = 'capacity';
        else {
          parts.set(file, encoded);
          for (const edge of result.edges)
            if (edge.to.startsWith('file/') && edge.from.startsWith('file/'))
              depend(file, edge.to.slice(5));
        }
      }
      return result;
    },
    snapshot(): GraphSnapshot | undefined {
      if (stats.reason === 'capacity') return;
      return { configuration, policy, hashes, parts, reverse };
    },
  };
}
