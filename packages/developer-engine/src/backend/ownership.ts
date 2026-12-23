import { lineLimit, type BackendRules } from './rules.js';
import { posix } from 'node:path';
import type { BackendAnalyzer, BackendImport, BackendSource, SourceFacts } from './analyzer.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';

type SharedDependencies = Map<string, Map<string, SourceLocation>>;
type Owner =
  | { kind: 'feature'; root: string }
  | { kind: 'shared'; root: string; name: string }
  | { kind: 'project' };

function owner({ source: path, root: scope }: { source: string; root: string }): Owner {
  const prefix = scope ? scope + '/' : '';
  const root = path.match(/^(src\/features\/[^/]+(?:\/operations\/[^/]+)?)(?:\/|$)/u)?.[1];
  if (root) return { kind: 'feature', root: prefix + root };
  const name = path.match(/^src\/shared\/([^/]+)(?:\/|$)/u)?.[1];
  return name
    ? { kind: 'shared', root: prefix + 'src/shared/' + name, name: prefix + name }
    : { kind: 'project' };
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
  analyzer: BackendAnalyzer<unknown>,
  shared: SharedDependencies,
  rootEntries: ReadonlySet<string>,
  modulePath: NonNullable<BackendAnalyzer<unknown>['modulePath']>,
) {
  const { target } = ref;
  if (target.kind === 'external') return;
  const candidates = target.kind === 'local' ? [target.path] : target.candidates;
  for (const candidate of candidates) {
    const module = modulePath(candidate, ref, 'to');
    const to = owner(module);
    const path = posix.join(module.root, module.source);
    const entry = !ref.location.file.includes('/') && rootEntries.has(candidate);
    const facade =
      from.kind === 'project' &&
      (analyzer.language !== 'typescript' || rootEntries.has(ref.location.file)) &&
      to.kind === 'feature' &&
      !to.root.includes('/operations/') &&
      analyzer.featureEntries?.some((file) => path === to.root + '/' + file);
    if ((!inSource(module.source) && !entry) || (!facade && !canImport(from, to)))
      return 'Import crosses a private owner or source root.';
    if (to.kind !== 'shared' || (from.kind === 'shared' && from.name === to.name)) continue;
    if (path !== to.root && !analyzer.publicEntries.some((file) => path === to.root + '/' + file))
      return 'Import the public entry point of ' + to.root + '.';
    if (from.kind === 'shared' && !ref.typeOnly && !ref.testOnly && target.kind === 'local') {
      const outgoing = shared.get(from.name) ?? new Map<string, SourceLocation>();
      outgoing.set(to.name, ref.location);
      shared.set(from.name, outgoing);
    }
  }
}

export interface CheckedSource<T> {
  facts: SourceFacts<T>;
  diagnostics: BackendDiagnostic[];
  shared: SharedDependencies;
  unresolved: BackendImport[];
}

function checkFile<T>(
  input: BackendSource,
  analyzer: BackendAnalyzer<T>,
  paths: ReadonlySet<string>,
  rootEntries: ReadonlySet<string>,
  maxLines: number,
  modulePath: NonNullable<BackendAnalyzer<T>['modulePath']>,
): CheckedSource<T> {
  const path = input.path;
  const shared: SharedDependencies = new Map();
  const unresolved: BackendImport[] = [];
  const facts = analyzer.analyze(input, paths);
  const from = owner(modulePath(path));
  const diagnostics = [...facts.diagnostics];
  if (facts.diagnostics.length) return { facts, diagnostics, shared, unresolved };
  const excess = facts.meaningfulLines[maxLines];
  if (excess)
    diagnostics.push({
      ...excess,
      code: 'backend/line-limit',
      message:
        'Extract a private part or field group. This file exceeds ' +
        maxLines +
        ' meaningful lines.',
    });
  for (const ref of facts.imports) {
    if (ref.target.kind === 'unresolved' || ref.target.kind === 'ambiguous') unresolved.push(ref);
    const origin = analyzer.modulePath ? owner(modulePath(path, ref, 'from')) : from;
    const message = checkImport(origin, ref, analyzer, shared, rootEntries, modulePath);
    if (message) diagnostics.push({ ...ref.location, code: 'backend/import', message });
  }

  return { facts, diagnostics, shared, unresolved };
}

export function analyzeBackendSources<T>(
  inputs: readonly BackendSource[],
  analyzer: BackendAnalyzer<T>,
  options: BackendRules & { includeRootEntries?: boolean } = {},
) {
  return inspectSourceSet(inputs, analyzer, {
    ...(options.maxMeaningfulLines !== undefined && {
      maxMeaningfulLines: options.maxMeaningfulLines,
    }),
    ...(options.includeRootEntries && { includeRootEntries: true }),
  });
}

export function inspectSourceSet<T>(
  inputs: readonly BackendSource[],
  analyzer: BackendAnalyzer<T>,
  options: BackendRules & {
    includeRootEntries?: boolean;
    checked?: Map<string, CheckedSource<T>>;
  } = {},
) {
  const maxLines = lineLimit(options);
  const files = new Map<string, SourceFacts<T> & { owner: Owner }>();
  const shared: SharedDependencies = new Map();
  const diagnostics: BackendDiagnostic[] = [];
  const unresolved: BackendImport[] = [];
  const generated: string[] = [];
  const ordered = [...inputs].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const modulePath: NonNullable<BackendAnalyzer<T>['modulePath']> =
    analyzer.modulePath ?? ((source: string) => ({ source, root: '' }));
  const paths = new Set(
    ordered
      .map((input) => input.path)
      .filter(
        (path) =>
          inSource(modulePath(path).source) &&
          posix.normalize(path) === path &&
          !path.startsWith('../') &&
          !posix.isAbsolute(path) &&
          !path.includes('\\'),
      ),
  );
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
    const checked =
      options.checked?.get(path) ??
      checkFile(input, analyzer, paths, rootEntries, maxLines, modulePath);
    options.checked?.set(path, checked);
    const { facts } = checked;
    if (files.has(path))
      diagnostics.push({
        ...facts.location,
        code: 'backend/path',
        message: 'Duplicate source path.',
      });
    files.set(path, { ...facts, owner: owner(modulePath(path)) });
    for (const diagnostic of checked.diagnostics) diagnostics.push({ ...diagnostic });
    for (const edge of checked.unresolved) unresolved.push(edge);
    for (const [name, edges] of checked.shared) {
      const outgoing = shared.get(name) ?? new Map<string, SourceLocation>();
      for (const [to, location] of edges) outgoing.set(to, location);
      shared.set(name, outgoing);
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
