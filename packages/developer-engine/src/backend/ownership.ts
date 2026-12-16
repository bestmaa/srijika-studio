import { posix } from 'node:path';
import type { BackendAnalyzer, BackendImport, BackendSource, SourceFacts } from './analyzer.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';

type SharedDependencies = Map<string, Map<string, SourceLocation>>;
type Owner =
  | { kind: 'feature'; root: string }
  | { kind: 'shared'; root: string; name: string }
  | { kind: 'project' };

function owner(path: string): Owner {
  const root = path.match(/^(src\/features\/[^/]+(?:\/operations\/[^/]+)?)(?:\/|$)/u)?.[1];
  if (root) return { kind: 'feature', root };
  const name = path.match(/^src\/shared\/([^/]+)(?:\/|$)/u)?.[1];
  return name ? { kind: 'shared', root: 'src/shared/' + name, name } : { kind: 'project' };
}

function inSource(path: string) {
  return path.startsWith('src/') && !path.includes('\\') && posix.normalize(path) === path;
}

function canImport(from: Owner, to: Owner) {
  if (to.kind !== 'feature') return true;
  return (
    from.kind === 'feature' &&
    (from.root === to.root ||
      from.root.startsWith(to.root + '/') ||
      to.root.startsWith(from.root + '/'))
  );
}

function checkImport(
  from: Owner,
  ref: BackendImport,
  entries: readonly string[],
  shared: SharedDependencies,
  rootEntries: ReadonlySet<string>,
) {
  const { target } = ref;
  if (target.kind === 'external') return;
  const candidates = target.kind === 'local' ? [target.path] : target.candidates;
  for (const candidate of candidates) {
    const to = owner(candidate);
    const entry = !ref.location.file.includes('/') && rootEntries.has(candidate);
    if ((!inSource(candidate) && !entry) || !canImport(from, to))
      return 'Import crosses a private owner or source root.';
    if (to.kind !== 'shared' || (from.kind === 'shared' && from.name === to.name)) continue;
    if (candidate !== to.root && !entries.some((file) => candidate === to.root + '/' + file))
      return 'Import the public entry point of ' + to.root + '.';
    if (from.kind === 'shared' && !ref.typeOnly && target.kind === 'local') {
      const outgoing = shared.get(from.name) ?? new Map<string, SourceLocation>();
      outgoing.set(to.name, ref.location);
      shared.set(from.name, outgoing);
    }
  }
}

export function analyzeBackendSources<T>(
  inputs: readonly BackendSource[],
  analyzer: BackendAnalyzer<T>,
  options: { includeRootEntries?: boolean } = {},
) {
  const files = new Map<string, SourceFacts<T> & { owner: Owner }>();
  const shared: SharedDependencies = new Map();
  const diagnostics: BackendDiagnostic[] = [];
  const unresolved: BackendImport[] = [];
  const generated: string[] = [];
  const ordered = [...inputs].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const paths = new Set(ordered.map((input) => input.path).filter(inSource));
  const rootEntries = new Set<string>();
  if (options.includeRootEntries) {
    for (const { path } of inputs) {
      if (!path || path === '.' || path === '..' || /[/\\:]/u.test(path)) continue;
      rootEntries.add(path);
      paths.add(path);
    }
  }
  for (const input of ordered) {
    const path = input.path;
    if (
      path.startsWith('.srijika/generated/') &&
      posix.normalize(path) === path &&
      !path.includes('\\')
    ) {
      generated.push(path);
      continue;
    }
    if (!paths.has(path)) {
      diagnostics.push({
        file: path,
        line: 1,
        column: 1,
        start: 0,
        end: 0,
        code: 'backend/path',
        message: 'Expected a normalized path under src/.',
      });
      continue;
    }
    const facts = analyzer.analyze(input, paths);
    if (files.has(path))
      diagnostics.push({
        ...facts.location,
        code: 'backend/path',
        message: 'Duplicate source path.',
      });
    const from = owner(path);
    files.set(path, { ...facts, owner: from });
    diagnostics.push(...facts.diagnostics);
    if (facts.diagnostics.length) continue;
    const excess = facts.meaningfulLines[28];
    if (excess)
      diagnostics.push({
        ...excess,
        code: 'backend/line-limit',
        message: 'Extract a private part or field group. This file exceeds 28 meaningful lines.',
      });
    for (const ref of facts.imports) {
      if (ref.target.kind === 'unresolved' || ref.target.kind === 'ambiguous') unresolved.push(ref);
      const message = checkImport(from, ref, analyzer.publicEntries, shared, rootEntries);
      if (message) diagnostics.push({ ...ref.location, code: 'backend/import', message });
    }
  }
  checkSharedCycles(shared, diagnostics);
  return { files, generated, diagnostics, unresolved };
}

function checkSharedCycles(shared: SharedDependencies, diagnostics: BackendDiagnostic[]) {
  const visited = new Set<string>();
  const path = new Set<string>();
  function visit(capability: string) {
    if (visited.has(capability)) return;
    visited.add(capability);
    path.add(capability);
    for (const [dependency, source] of shared.get(capability) ?? []) {
      if (path.has(dependency)) {
        diagnostics.push({
          ...source,
          code: 'backend/shared-cycle',
          message:
            'Runtime dependency from shared/' +
            capability +
            ' to shared/' +
            dependency +
            ' closes a cycle.',
        });
      } else {
        visit(dependency);
      }
    }
    path.delete(capability);
  }
  for (const capability of shared.keys()) visit(capability);
}
