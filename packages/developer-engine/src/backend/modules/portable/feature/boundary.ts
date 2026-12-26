import { assetEdges } from './assets.js';
import { compareText } from '../../../impact.js';
import { readCurrent } from '../../files.js';
import { state } from '../../planner.js';
import { ownershipConflicts } from '../ownership.js';
import type { FeatureFile } from './files.js';
import type { FeatureScope } from './scope.js';

export interface FeatureEdge {
  kind: 'shared' | 'consumer' | 'unresolved';
  path: string;
  related?: string;
  line: number;
}

export async function featureBoundary(
  scope: FeatureScope,
  feature: string,
  files: FeatureFile[],
  contents: ReadonlyMap<string, Uint8Array>,
  blockers: Set<string>,
) {
  const { graph, prefix, policy, fs, allowsPath } = scope;
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const owned = new Set(files.map((f) => f.path));
  const resources: string[] = [];
  const operations: string[] = [];
  const edges = new Map<string, FeatureEdge>();
  if (graph.withheld) blockers.add('Review withheld graph connections.');
  for (const node of graph.nodes) {
    if (!owned.has(node.location.file)) continue;
    if (node.kind === 'operation') {
      const id = node.id.split('::').at(-1)!.replace('/operation/', '.');
      if (/^[a-z][a-z0-9_]*[.][a-z][a-zA-Z0-9_]*$/.test(id) && policy.allowsText(id))
        operations.push(id);
      else blockers.add('Review withheld operation names.');
    }
    if (node.kind !== 'resource') continue;
    const name = node.label;
    if (!policy.allowsText(name) || !/^[a-z][a-z0-9_]{0,62}$/.test(name))
      blockers.add('Review withheld resource names.');
    else resources.push(name);
  }
  resources.sort();
  for (const { from, to, location } of graph.edges) {
    const caller = nodes.get(from);
    const dependency = nodes.get(to);
    if (!caller || !dependency) continue;
    const a = caller.location.file,
      b = dependency.location.file;
    const inside = owned.has(a);
    const unknown = dependency.kind === 'uncertain' || caller.kind === 'uncertain';
    if (!inside && !owned.has(b)) continue;
    if (inside && owned.has(b) && !unknown) continue;
    const path = inside ? a : b;
    const other = inside ? b : a;
    const unresolved = unknown || (other.startsWith(feature + '/') && !owned.has(other));
    const edge: FeatureEdge = {
      kind: unresolved ? 'unresolved' : inside ? 'shared' : 'consumer',
      path,
      line: location.file === path ? location.line : (inside ? caller : dependency).location.line,
      ...(path !== other && !unresolved && allowsPath(other) && { related: other }),
    };
    edges.set(JSON.stringify(edge), edge);
    if (edges.size > 1024) throw new Error('Too many dependencies.');
    if (unresolved) blockers.add('Resolve unknown or excluded connections before export.');
  }
  for (const edge of await assetEdges(scope, feature, contents)) {
    edges.set(JSON.stringify(edge), edge);
    if (edges.size > 1024) throw new Error('Too many dependencies.');
    if (edge.kind === 'unresolved')
      blockers.add('Review missing, excluded or unsupported asset imports.');
  }
  const lock = await readCurrent(fs, prefix + 'srijika.modules.json');
  const tracked = Object.keys(state(lock).files);
  if (
    tracked.some(
      (path) =>
        path.toLowerCase().startsWith((feature + '/').toLowerCase()) ||
        (prefix + path).toLowerCase().startsWith((feature + '/').toLowerCase()),
    )
  )
    blockers.add('The module lock already claims this feature.');
  for (const conflict of ownershipConflicts([{ name: feature, files, resources }]))
    blockers.add(conflict);
  return {
    resources,
    operations: operations.sort(),
    edges: [...edges.entries()].sort(([a], [b]) => compareText(a, b)).map(([, edge]) => edge),
  };
}
