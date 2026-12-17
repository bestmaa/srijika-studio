import { posix } from 'node:path';
import { parse, type TomlTableWithoutBigInt as Table } from 'smol-toml';

import { runtimePath, type RustStarter } from './rust-starter.js';

export const ignoredRustRoots = new Set(['node_modules', '.git', '.srijika', 'target']);

export function rustDirectory(from: string, value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 1024 ||
    value.startsWith('/') ||
    /[\\:\0*?[\]{}]/u.test(value)
  )
    throw new Error('Unsupported Cargo path. Use a relative directory within the workspace.');
  const dir = posix.join(from, value).replace(/\/$/u, '');
  const parts = dir.split('/');
  if (parts.includes('..') || parts.length > 32 || parts.some((part) => ignoredRustRoots.has(part)))
    throw new Error(
      'Cargo paths must stay inside the workspace and outside generated directories.',
    );
  return dir === '.' ? '' : dir;
}

function table(value: unknown): Table {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Date)
    throw new Error('Expected a Cargo manifest table.');
  return value as Table;
}

function identifier(name: unknown): string {
  if (typeof name !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_-]*$/u.test(name))
    throw new Error('Unsupported Cargo package or dependency name.');
  return name;
}

export function cargoManifest(source: string, file: string) {
  let data: Table;
  try {
    data = parse(source, { unsafeKeyBehaviour: 'throw', maxDepth: 32 });
  } catch {
    throw new Error('Invalid or unsupported TOML in ' + file + '.');
  }
  const overrides = [table(data['replace']), ...Object.values(table(data['patch'])).map(table)];
  for (const group of overrides) {
    if (
      Object.values(group).some(
        (entry) => typeof entry !== 'string' && table(entry)['path'] !== undefined,
      )
    )
      throw new Error('Local Cargo patch and replace overrides need explicit path dependencies.');
  }
  return data;
}

export function rustWorkspace(manifest: Table) {
  const workspace = table(manifest['workspace']);
  function patterns(name: string) {
    const values = workspace[name] ?? [];
    if (
      !Array.isArray(values) ||
      values.length > 128 ||
      !values.every((v) => typeof v === 'string')
    )
      throw new Error('Expected at most 128 paths in workspace.' + name + '.');
    return values;
  }
  return {
    members: patterns('members'),
    exclude: patterns('exclude'),
    dependencies: table(workspace['dependencies']),
  };
}

interface Dependency {
  alias: string;
  root: string;
  packageName: string;
  renamed: boolean;
}

function localDependency(
  alias: string,
  value: unknown,
  root: string,
  inherited: Table,
): Dependency | undefined {
  if (typeof value === 'string') return;
  let spec = table(value);
  if (spec['workspace'] !== undefined) {
    if (
      spec['workspace'] !== true ||
      spec['path'] !== undefined ||
      spec['package'] !== undefined ||
      !Object.hasOwn(inherited, alias)
    )
      throw new Error('Invalid or missing workspace dependency: ' + alias + '.');
    if (typeof inherited[alias] === 'string') return;
    spec = table(inherited[alias]);
    root = '';
    if (spec['workspace'] !== undefined)
      throw new Error('Cannot inherit a nested workspace dependency.');
  }
  if (spec['path'] === undefined) return;
  if (spec['git'] !== undefined)
    throw new Error('Ambiguous local and Git dependency: ' + alias + '.');
  return {
    alias: identifier(alias).replaceAll('-', '_'),
    packageName: identifier(spec['package'] ?? alias),
    root: rustDirectory(root, spec['path']),
    renamed: spec['package'] !== undefined,
  };
}

function localDependencies(root: string, manifest: Table, inherited: Table, starter?: RustStarter) {
  const paths: Dependency[] = [];
  // Read conditional, build and development paths without evaluating build scripts.
  const sections = [manifest, ...Object.values(table(manifest['target'])).map(table)];
  for (const section of sections) {
    for (const key of [
      'dependencies',
      'dev-dependencies',
      'build-dependencies',
      'dev_dependencies',
      'build_dependencies',
    ]) {
      for (const [name, spec] of Object.entries(table(section[key]))) {
        if (
          starter &&
          section === manifest &&
          key === 'dependencies' &&
          runtimePath(name, spec, starter.gateways)
        )
          continue;
        const dep = localDependency(name, spec, root, inherited);
        if (dep) paths.push(dep);
        if (paths.length > 2048) throw new Error('Too many local Cargo dependencies.');
      }
    }
  }
  return paths;
}

export function rustPackage(
  root: string,
  manifest: Table,
  inherited: Table,
  starter?: RustStarter,
) {
  const pkg = table(manifest['package']);
  const packageName = identifier(pkg['name']);
  if (pkg['workspace'] !== undefined && rustDirectory(root, pkg['workspace']) !== '')
    throw new Error('Select the containing Cargo workspace.');
  const lib = table(manifest['lib']);
  const bins = manifest['bin'] ?? [];
  if (
    !Array.isArray(bins) ||
    bins.length > 1 ||
    bins.some((bin) => table(bin)['path'] !== undefined && table(bin)['path'] !== 'src/main.rs') ||
    (lib['path'] !== undefined && lib['path'] !== 'src/lib.rs') ||
    (pkg['build'] !== undefined &&
      typeof pkg['build'] !== 'boolean' &&
      pkg['build'] !== 'build.rs') ||
    pkg['autobins'] === false ||
    pkg['autolib'] === false
  )
    throw new Error('Unsupported Cargo target. Use src/main.rs, src/lib.rs and build.rs.');
  return {
    packageName,
    name: identifier(lib['name'] ?? packageName).replaceAll('-', '_'),
    needsLibrary: manifest['lib'] !== undefined,
    needsBinary: bins.length > 0,
    ...(starter && { starter }),
    local: localDependencies(root, manifest, inherited, starter),
  };
}
