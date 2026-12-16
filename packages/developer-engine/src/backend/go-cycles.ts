import type { BackendImport } from './analyzer.js';
import { directory } from './go-packages.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';

// Internal packages can form a cycle even when every file has the same owner.
// Test dependencies are not part of the production package graph.
export function checkGoCycles(edges: BackendImport[], diagnostics: BackendDiagnostic[]) {
  const graph = new Map<string, Map<string, SourceLocation>>();
  for (const { location, target, testOnly } of edges) {
    if (target.kind !== 'local' || testOnly) continue;
    const from = directory(location.file);
    const to = directory(target.path);
    if (from === to) continue;
    const outgoing = graph.get(from) ?? new Map<string, SourceLocation>();
    if (!outgoing.has(to)) outgoing.set(to, location);
    graph.set(from, outgoing);
  }
  const seen = new Set<string>();
  const active = new Set<string>();
  function visit(dir: string) {
    seen.add(dir);
    active.add(dir);
    for (const [next, location] of graph.get(dir) ?? []) {
      if (active.has(next)) {
        diagnostics.push({
          ...location,
          code: 'backend/go-cycle',
          message:
            'Go import closes a package cycle between ' +
            (dir || '.') +
            ' and ' +
            (next || '.') +
            '.',
        });
      } else if (!seen.has(next)) visit(next);
    }
    active.delete(dir);
  }
  for (const dir of graph.keys()) if (!seen.has(dir)) visit(dir);
}
