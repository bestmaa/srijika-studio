import type { WorkspaceGraph, WorkspaceGraphNode } from '../workspace-graph-model.js';
import {
  compareText,
  type BackendImpactGraph,
  type ImpactEdge,
  type ImpactNode,
} from './impact.js';

interface Reason {
  selector: string;
  via: string;
  reason: string;
}
export interface AffectedTestPlan {
  revision: string;
  mode: 'selected' | 'all' | 'fallback';
  warnings: string[];
  tests: { file: string; reasons: Reason[] }[];
}

function relative(path: string) {
  if (
    !path ||
    path.length > 1024 ||
    path.startsWith('-') ||
    /[\\:\p{Cc}]/u.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('Use a graph ID or a project-relative path with forward slashes.');
  return path;
}

export function supportsNodeTestFile(file: string) {
  return /(?:^|\/|\.)(?:test|spec)\.[cm]?[jt]s$/.test(file);
}

type TestNode = ImpactNode | WorkspaceGraphNode;

function connectionWarning(node: TestNode) {
  const { file, line, column } = node.location;
  const next =
    node.kind === 'route'
      ? 'Review the route path and its handler.'
      : node.label === 'Unresolved request' || node.label === 'Ambiguous route'
        ? 'Review the request URL, method and matching route.'
        : /import/i.test(node.label)
          ? 'Review the import and its path mapping.'
          : 'Review this dependency.';
  return (
    `Unresolved connection in ${file}:${line}:${column} (${node.label}). ` +
    next +
    ` Inspect graph node ${node.id} and verify the full suite while the connection is uncertain.`
  );
}

export function planAffectedTests(
  graph: BackendImpactGraph | WorkspaceGraph,
  selectors: readonly string[],
  all = false,
  visit?: (node: TestNode, selector: string) => void,
): AffectedTestPlan {
  if (all ? selectors.length > 0 : !selectors.length || selectors.length > 64)
    throw new Error('Provide 1–64 changed paths or graph IDs, or use --all alone.');
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const callers = new Map<string, ImpactEdge[]>();
  for (const edge of graph.edges) {
    const edges = callers.get(edge.to) ?? [];
    edges.push(edge);
    callers.set(edge.to, edges);
  }

  const selected = new Map<string, Reason[]>();
  const warnings = new Set<string>();
  const choose = (node: TestNode, reason: Reason) => {
    const file = relative(node.location.file);
    const existing = selected.get(file) ?? [];
    if (!existing.some((item) => item.selector === reason.selector)) existing.push(reason);
    selected.set(file, existing);
  };

  for (const selector of [...new Set(selectors)].sort(compareText)) {
    if (!selector || selector.length > 1024 || /\p{Cc}/u.test(selector))
      throw new Error('Invalid test selector.');
    const exact = nodes.get(selector);
    const file =
      exact?.location.file ?? relative(selector.replace(/^file:/, '').replace(/^\.\//, ''));
    const roots =
      exact && !exact.id.startsWith('file/')
        ? [exact]
        : graph.nodes.filter((node) => node.location.file === file);
    if (!roots.length) {
      warnings.add('Unknown or deleted change: ' + selector);
      // Even an unindexed migration can affect every declared consumer of its app.
      if (!('apps' in graph)) continue;
      const owner = graph.apps.find((app) => file.startsWith(app.root + '/'));
      const root = owner && nodes.get(owner.id + '::mixed/root');
      if (!root) continue;
      roots.push(root);
    }
    const queue = roots.map((node) => ({ node, via: node.id, reason: 'Changed directly' }));
    const seen = new Set(roots.map((node) => node.id));
    let covered = false;
    for (let i = 0; i < queue.length; i++) {
      const { node, via, reason } = queue[i]!;
      visit?.(node, selector);
      if (node.kind === 'test') {
        choose(node, { selector, via, reason });
        covered = true;
      }
      for (const edge of callers.get(node.id) ?? []) {
        if (seen.has(edge.from)) continue;
        const caller = nodes.get(edge.from);
        if (!caller) throw new Error('Unknown caller in test graph.');
        seen.add(edge.from);
        queue.push({ node: caller, via: node.id, reason: edge.reason });
      }
    }
    if (!covered) warnings.add('No affected tests found for ' + selector);
  }

  for (const node of graph.nodes) {
    if (node.kind === 'uncertain' || (node.kind === 'route' && node.label === 'Dynamic route'))
      warnings.add(connectionWarning(node));
    if (all && node.kind === 'test')
      choose(node, { selector: '--all', via: node.id, reason: 'All indexed tests requested' });
  }
  if (!selected.size) warnings.add('No tests selected.');
  return {
    revision: graph.revision,
    mode: !selected.size || (!all && warnings.size) ? 'fallback' : all ? 'all' : 'selected',
    warnings: [...warnings].sort(compareText),
    tests: [...selected]
      .sort(([a], [b]) => compareText(a, b))
      .map(([file, reasons]) => ({ file, reasons })),
  };
}
