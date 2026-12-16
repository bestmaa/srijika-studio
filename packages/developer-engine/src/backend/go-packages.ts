import { posix } from 'node:path';
import type { BackendDiagnostic, SourceLocation } from './model.js';
import type { GoSyntax } from './go-syntax.js';

export interface GoPackage {
  files: string[];
  names: Set<string>;
  exports: Set<string>;
}

export function directory(file: string) {
  const dir = posix.dirname(file);
  return dir === '.' ? '' : dir;
}

// A Go package is the entry point. Keep the real path on each edge and use a
// single virtual file only when applying the common ownership rules.
export function logicalPackage(file: string, module: string, command = false) {
  const dir = directory(file);
  const parts = dir ? dir.split('/') : [];
  const offset = module ? module.split('/').length : 0;
  const marker = (part: string, i: number) =>
    (part === 'features' || part === 'shared') && i + 1 < parts.length;
  const local = parts.findIndex((part, i) => i >= offset && marker(part, i));
  const index = local < 0 && !command ? parts.findIndex(marker) : local;
  if (index < 0) return { root: module, source: 'src/package.go', prefix: module };
  const parent = parts.slice(0, index);
  const prefix = parent.join('/');
  if (parent.at(-1) === 'src' && prefix !== module) parent.pop();
  return {
    root: parent.join('/'),
    source: posix.join('src', ...parts.slice(index), 'package.go'),
    prefix,
  };
}

export function indexPackages(
  syntax: Map<string, GoSyntax>,
  diagnostics: BackendDiagnostic[],
  root: (path: string) => string,
) {
  const packages = new Map<string, GoPackage>();
  const tests = new Map<string, GoSyntax[]>();
  const physical = new Map<string, string>();
  for (const [path, tree] of syntax) {
    const dir = directory(path);
    const logical = logicalPackage(path, root(path), tree.name === 'main');
    const owner = /^src\/(features|shared)\/([^/]+)\//u.exec(logical.source);
    if (owner) {
      const { prefix } = logical;
      const key = [logical.root, owner[1], owner[2]].join('/');
      if (physical.has(key) && physical.get(key) !== prefix)
        diagnostics.push({
          ...tree.location,
          code: 'backend/ambiguous',
          message: 'Choose a single owner directory with or without the src prefix.',
        });
      else physical.set(key, prefix);
    }
    if (path.endsWith('_test.go')) {
      const entries = tests.get(dir) ?? [];
      entries.push(tree);
      tests.set(dir, entries);
      continue;
    }
    const pkg: GoPackage = packages.get(dir) ?? {
      files: [],
      names: new Set<string>(),
      exports: new Set<string>(),
    };
    pkg.files.push(path);
    pkg.names.add(tree.name);
    for (const name of tree.exports) pkg.exports.add(name);
    packages.set(dir, pkg);
  }
  function conflict(location: SourceLocation) {
    diagnostics.push({
      ...location,
      code: 'backend/ambiguous',
      message:
        'Expected a single Go package name in this directory, plus an optional external test package.',
    });
  }
  for (const [dir, pkg] of packages) {
    if (pkg.names.size > 1) for (const path of pkg.files) conflict(syntax.get(path)!.location);
    for (const tree of tests.get(dir) ?? []) {
      if (
        !pkg.names.has(tree.name) &&
        !(tree.name.endsWith('_test') && pkg.names.has(tree.name.slice(0, -5)))
      )
        conflict(tree.location);
    }
  }
  for (const [dir, entries] of tests) {
    if (packages.has(dir)) continue;
    const names = new Set(entries.map((tree) => tree.name.replace(/_test$/u, '')));
    if (names.size > 1) for (const tree of entries) conflict(tree.location);
  }
  return packages;
}

export function outsideInternal(from: string, to: string) {
  const parts = to.split('/');
  const index = parts.lastIndexOf('internal');
  if (index < 0) return false;
  const parent = parts.slice(0, index).join('/');
  return parent !== '' && from !== parent && !from.startsWith(parent + '/');
}

export function visibility(
  file: string,
  path: string,
  importer: string | undefined,
  specifier: string,
  root: (file: string) => string,
) {
  if (
    outsideInternal(directory(file), directory(path)) ||
    outsideInternal(importer ?? '', specifier)
  )
    return 'This Go internal package is private to its parent tree.';
  const target = logicalPackage(path, root(path));
  const source = logicalPackage(file, root(file));
  if (!source.source.startsWith('src/features/') || source.root !== target.root) return;
  const owner = (s: string) => s.match(/^src\/features\/[^/]+(?:\/operations\/[^/]+)?/u)?.[0];
  const to = owner(target.source);
  const from = owner(source.source);
  if (
    to &&
    from &&
    from !== to &&
    (from.startsWith(to + '/') || to.startsWith(from + '/')) &&
    target.source !== to + '/package.go'
  )
    return 'Use the feature or operation package instead of its private parts.';
}
