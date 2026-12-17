import type { Dirent } from 'node:fs';
import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendSource } from './analyzer.js';
import {
  cargoManifest,
  ignoredRustRoots,
  rustDirectory,
  rustPackage,
  rustWorkspace,
} from './rust-manifest.js';

import { starterEntry, type RustStarter } from './rust-starter.js';

export interface RustScan {
  tests?: boolean;
  input?: (path: string, source: string) => void;
}
export interface RustCrate {
  starter?: RustStarter;
  root: string;
  name: string;
  entries: string[];
  dependencies: Map<string, string>;
}

const maxSources = 2048;
const maxEntries = 16384;
const maxCrates = 128;

function reader(fs: SrijikaProjectFileSystem, scan: RustScan) {
  const contents = new Map<string, string>();
  let bytes = 0;
  let remaining = maxEntries;
  const cache = new Map<string, Dirent[]>();
  async function directory(root: string) {
    const cached = cache.get(root);
    if (cached) return cached;
    const entries = await fs.readDirectory(root || '.', {
      maximumEntries: remaining,
      entryLimitLabel: maxEntries,
      ignoredSymlinkNames: ignoredRustRoots,
    });
    remaining -= entries.length;
    cache.set(root, entries);
    return entries;
  }
  async function text(path: string) {
    const cached = contents.get(path);
    if (cached !== undefined) return cached;
    const content = await fs.readText(path, 256 * 1024);
    bytes += content.size;
    if (bytes > 16 * 1024 * 1024)
      throw new Error('Rust sources and manifests exceed the 16 MiB scan limit.');
    contents.set(path, content.source);
    if (!path.endsWith('.rs')) scan.input?.(path, content.source);
    return content.source;
  }
  async function optional(path: string) {
    return (await fs.isRegularFile(path)) ? text(path) : undefined;
  }
  async function manifest(root: string) {
    const path = posix.join(root, 'Cargo.toml');
    if (!(await fs.isRegularFile(path)))
      throw new Error('Missing local Cargo manifest: ' + path + '.');
    return cargoManifest(await text(path), path);
  }
  async function expand(pattern: string) {
    if (pattern !== '*' && !pattern.endsWith('/*')) return [rustDirectory('', pattern)];
    const prefix = pattern === '*' ? '' : rustDirectory('', pattern.slice(0, -2));
    const matches: string[] = [];
    for (const entry of await directory(prefix)) {
      if (entry.isDirectory() && !ignoredRustRoots.has(entry.name))
        matches.push(rustDirectory(prefix, entry.name));
    }
    return matches.sort();
  }
  async function scripts(root: string) {
    return (await directory(root))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.rs'))
      .map((entry) => posix.join(root, entry.name));
  }
  async function files(roots: string[]) {
    const paths = new Set<string>();
    for (const root of roots) for (const script of await scripts(root)) paths.add(script);
    if (remaining < 1) throw new Error('Rust scan exceeds the 16384-entry limit.');
    const nested = await fs.walkFiles(
      roots.flatMap((root) =>
        scan.tests
          ? [posix.join(root, 'src'), posix.join(root, 'tests')]
          : [posix.join(root, 'src')],
      ),
      {
        maximumFiles: Math.min(maxSources, remaining),
        maximumEntries: remaining,
        ignoredDirectoryNames: new Set(['.git', '.srijika', 'node_modules']),
        allowIgnoredDirectorySymlinks: true,
        acceptFile: (name) => name.endsWith('.rs') || name === 'Cargo.toml',
      },
    );
    for (const file of nested) {
      if (file.relativePath.endsWith('/Cargo.toml'))
        throw new Error('Nested Cargo package inside src/. Select each crate separately.');
      paths.add(file.relativePath);
    }
    if (paths.size > maxSources) throw new Error('Rust check exceeds the 2048-file limit.');
    return paths;
  }
  return { manifest, expand, files, scripts, text, optional };
}

type Reader = ReturnType<typeof reader>;
type Package = ReturnType<typeof rustPackage>;
async function packages(scan: Reader) {
  const manifest = await scan.manifest('');
  const workspace = rustWorkspace(manifest);
  const starter = await starterEntry(manifest, scan.optional);
  const roots = new Set<string>();
  const excluded = new Set<string>();
  function include(root: string) {
    roots.add(root);
    if (roots.size > maxCrates) throw new Error('Rust workspace exceeds the 128-crate limit.');
  }
  if (manifest['package']) include('');
  for (const pattern of workspace.exclude)
    for (const root of await scan.expand(pattern)) excluded.add(root);
  for (const pattern of workspace.members) {
    const members = await scan.expand(pattern);
    if (!members.length) throw new Error('Cargo workspace member pattern matched no directories.');
    for (const root of members) if (!excluded.has(root)) include(root);
  }
  if (!roots.size) throw new Error('Expected a Cargo package or workspace members.');
  const result = new Map<string, Package>();
  // The queue also covers path dependencies that Cargo includes implicitly.
  for (const root of roots) {
    const data = root ? await scan.manifest(root) : manifest;
    if (root && data['workspace'])
      throw new Error('Nested Cargo workspace. Select its directory separately.');
    const pkg = rustPackage(root, data, workspace.dependencies, root ? undefined : starter);
    result.set(root, pkg);
    for (const dep of pkg.local) include(dep.root);
  }
  return result;
}

function describe(root: string, all: Map<string, Package>, paths: Set<string>): RustCrate {
  const pkg = all.get(root);
  const lib = posix.join(root, 'src/lib.rs');
  const main = posix.join(root, 'src/main.rs');
  const entries = [lib, main].filter((path) => paths.has(path));
  if (
    pkg &&
    (!entries.length ||
      (pkg.needsLibrary && !paths.has(lib)) ||
      (pkg.needsBinary && !paths.has(main)))
  )
    throw new Error(
      'Missing conventional Rust entry point in ' +
        (root || '.') +
        '. Use src/lib.rs or src/main.rs.',
    );
  const dependencies = new Map<string, string>();
  for (const dep of pkg?.local ?? []) {
    const target = all.get(dep.root);
    const path = posix.join(dep.root, 'src/lib.rs');
    if (!target || target.packageName !== dep.packageName || !paths.has(path))
      throw new Error('Expected a matching local library for Cargo dependency ' + dep.alias + '.');
    const alias = dep.renamed ? dep.alias : target.name;
    if (dependencies.has(alias) && dependencies.get(alias) !== path)
      throw new Error('Ambiguous local Cargo dependency ' + alias + '. Use distinct aliases.');
    dependencies.set(alias, path);
  }
  const tests = posix.join(root, 'tests') + '/';
  for (const path of [...paths].sort()) {
    if (path.startsWith(tests) && /^(?:[^/]+|[^/]+\/main)\.rs$/u.test(path.slice(tests.length)))
      entries.push(path);
  }
  return {
    root,
    name: pkg?.name ?? 'crate',
    entries,
    dependencies,
    ...(pkg?.starter && { starter: pkg.starter }),
  };
}

export async function readRustWorkspace(
  fs: SrijikaProjectFileSystem,
  options: RustScan = {},
): Promise<{ sources: BackendSource[]; crates: RustCrate[] }> {
  const scan = reader(fs, options);
  const all = (await fs.isRegularFile('Cargo.toml'))
    ? await packages(scan)
    : new Map<string, Package>();
  const roots = all.size ? [...all.keys()].sort() : [''];
  if (all.size && !all.has('') && (await scan.scripts('')).length) roots.unshift('');
  const paths = await scan.files(roots);
  const crates = roots.map((root) => describe(root, all, paths));
  const sources: BackendSource[] = [];
  for (const path of [...paths].sort()) sources.push({ path, source: await scan.text(path) });
  return { sources, crates: sources.length ? crates : [] };
}
