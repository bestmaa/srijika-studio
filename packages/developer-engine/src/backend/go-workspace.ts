import { readBatches } from '../source-batches.js';
import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendSource } from './analyzer.js';
import {
  goDirectory,
  goIgnored,
  goManifest,
  skipGoName,
  type GoModule,
  type GoReplacement,
} from './go-manifest.js';
import type { GoSelection } from './go-selection.js';
import type { BackendDiagnostic } from './model.js';

type GoResolution = { kind: 'external' } | { kind: 'local' | 'ambiguous'; directories: string[] };

export interface GoWorkspace {
  sources: BackendSource[];
  diagnostics: BackendDiagnostic[];
  root(this: void, file: string): string;
  importPath(file: string): string | undefined;
  resolve(file: string, specifier: string, includeMissing?: boolean): GoResolution;
}

export type GoManifestObserver = (path: string, source: string) => void;

function reader(
  fs: SrijikaProjectFileSystem,
  observe?: GoManifestObserver,
  selection?: GoSelection,
) {
  let bytes = 0;
  let remaining = 16384;
  let directories = 0;
  const read = (path: string) => fs.readText(path, 256 * 1024);
  function count(path: string, content: Awaited<ReturnType<typeof read>>) {
    bytes += content.size;
    if (bytes > 16 * 1024 * 1024)
      throw new Error('Go sources and manifests exceed the 16 MiB scan limit.');
    if (!path.endsWith('.go')) observe?.(path, content.source);
    return content.source;
  }
  async function text(path: string) {
    return count(path, await read(path));
  }
  async function manifest(root: string) {
    const file = posix.join(root, 'go.mod');
    if (!(await fs.isRegularFile(file)))
      throw new Error('Missing local Go manifest: ' + file + '.');
    return goManifest(await text(file), file);
  }
  const paths: string[] = [];
  async function visit(dir: string, member = true): Promise<void> {
    if (selection && !selection.visits(dir)) return;
    const includeFiles = !selection || selection.includes(dir);
    if (++directories > 2048 || dir.split('/').length > 32)
      throw new Error('Go scan exceeds the 2048-directory or 32-level limit.');
    // Each selected module has a separate traversal. An unselected nested module is opaque.
    if (!member && (await fs.isRegularFile(posix.join(dir, 'go.mod')))) return;
    const entries = await fs.readDirectory(dir || '.', {
      maximumEntries: remaining,
      entryLimitLabel: 16384,
      ignoredSymlinkNames: goIgnored,
    });
    remaining -= entries.length;
    for (const entry of entries) {
      if (skipGoName(entry.name)) continue;
      if (/[\\:\r\n]/u.test(entry.name)) throw new Error('Unsupported Go workspace filename.');
      const path = posix.join(dir, entry.name);
      if (entry.isDirectory()) await visit(path, false);
      else if (includeFiles && entry.name.endsWith('.go')) {
        if (!entry.isFile()) throw new Error('Expected a regular Go source file.');
        paths.push(path);
        if (paths.length > 2048) throw new Error('Go check exceeds the 2048-file limit.');
      }
    }
  }
  async function sources(roots: Iterable<string>) {
    for (const root of roots) await visit(root);
    const result: BackendSource[] = [];
    // Charge bytes in path order even when later reads complete first.
    const files = readBatches(paths.sort(), async (path) => ({ path, file: await read(path) }));
    for await (const { path, file } of files) result.push({ path, source: count(path, file) });
    return result;
  }
  return { text, manifest, sources };
}

type Reader = ReturnType<typeof reader>;
interface Target {
  roots: Set<string>;
  remote: boolean;
}

function bindings() {
  const names = new Map<string, string | undefined>();
  const targets = new Map<string, Target>();
  const diagnostics: BackendDiagnostic[] = [];
  function bind(mod: GoModule, root: string | null) {
    const current = targets.get(mod.path) ?? { roots: new Set<string>(), remote: false };
    const before = current.roots.size + Number(current.remote);
    if (root === null) current.remote = true;
    else current.roots.add(root);
    if (before === 1 && current.roots.size + Number(current.remote) > 1) {
      diagnostics.push({
        ...mod.location,
        code: 'backend/ambiguous',
        message: 'Ambiguous Go module ' + mod.path + '. Select a single target in go.work.',
      });
    }
    targets.set(mod.path, current);
  }
  return { names, targets, diagnostics, bind };
}

async function modules(fs: SrijikaProjectFileSystem, scan: Reader) {
  const result = bindings();
  const { names, bind } = result;
  const work = (await fs.isRegularFile('go.work'))
    ? goManifest(await scan.text('go.work'), 'go.work')
    : undefined;
  if (!work && !(await fs.isRegularFile('go.mod'))) {
    names.set('', undefined);
    return result;
  }
  const members = work?.uses ?? new Set(['']);
  const replacements: { base: string; rule: GoReplacement }[] = [];
  const overrides = new Set<string>();
  for (const rule of work?.replacements ?? []) {
    overrides.add(rule.path + '@' + rule.version);
    replacements.push({ base: '', rule });
  }
  for (const base of [...members].sort()) {
    const data = await scan.manifest(base);
    names.set(base, data.module!.path);
    bind(data.module!, base);
    for (const rule of data.replacements) {
      if (overrides.has(rule.path + '@') || overrides.has(rule.path + '@' + rule.version)) continue;
      replacements.push({ base, rule });
      if (replacements.length > 2048) throw new Error('Too many Go replacements.');
    }
  }
  // Workspace members have no version. Their version-specific replacements only
  // affect non-workspace users. Dependency go.mod overrides do not apply either.
  const unversioned = new Set(names.values());
  for (const { base, rule } of replacements) {
    if (rule.version && unversioned.has(rule.path)) continue;
    const root = rule.directory === null ? null : goDirectory(base, rule.directory);
    bind(rule, root);
    if (root === null || members.has(root)) continue;
    if (!names.has(root)) {
      if (names.size >= 128) throw new Error('Go workspace exceeds the 128-module limit.');
      await scan.manifest(root);
      names.set(root, rule.path);
    } else if (names.get(root) !== rule.path) names.set(root, undefined);
  }
  return result;
}

function parent(path: string) {
  const dir = posix.dirname(path);
  return dir === '.' || dir === path ? '' : dir;
}

export async function readGoWorkspace(
  fs: SrijikaProjectFileSystem,
  observe?: GoManifestObserver,
  selection?: GoSelection,
): Promise<GoWorkspace> {
  const scan = reader(fs, observe, selection);
  const { targets, names, diagnostics } = await modules(fs, scan);
  if (selection && names.size === 1 && names.has('') && !names.get(''))
    throw new Error('Provide go.mod or go.work to resolve local imports with --check-packages.');
  const sources = await scan.sources(names.keys());
  const packages = new Set(sources.map(({ path }) => parent(path)));

  function root(file: string) {
    while (file && !names.has(file)) file = parent(file);
    return file;
  }
  function importPath(file: string) {
    const base = root(file);
    const name = names.get(base);
    if (name) return posix.join(name, parent(file).slice(base ? base.length + 1 : 0));
    return undefined;
  }
  function resolve(_file: string, specifier: string, includeMissing = false): GoResolution {
    if (
      specifier.length > 4096 ||
      specifier.split('/').some((part) => !part || part === '..' || part === '.')
    )
      return { kind: 'local', directories: [] };
    let missing: GoResolution = { kind: 'external' };
    const found = new Set<string>();
    let omitted = false;
    // A single import can name packages under overlapping module prefixes. Let the
    // active build constraints decide among populated candidates.
    for (let prefix = specifier; prefix; prefix = parent(prefix)) {
      const target = targets.get(prefix);
      if (!target?.roots.size) continue;
      const suffix = specifier.slice(prefix.length + 1);
      const candidates = [...target.roots]
        .map((base) => ({ base, path: suffix ? posix.join(base, suffix) : base }))
        .filter(({ base, path }) => root(path) === base)
        .map(({ path }) => path)
        .sort();
      if (target.remote || target.roots.size > 1)
        return { kind: 'ambiguous', directories: candidates };
      if (missing.kind === 'external') missing = { kind: 'local', directories: candidates };
      for (const path of candidates) {
        if (selection && !selection.includes(path)) omitted = true;
        if (includeMissing || packages.has(path)) found.add(path);
      }
    }
    // A selected package cannot disambiguate an unchecked overlapping module.
    if (omitted && found.size) return { kind: 'ambiguous', directories: [...found].sort() };
    return found.size ? { kind: 'local', directories: [...found].sort() } : missing;
  }
  return { sources, diagnostics, root, importPath, resolve };
}
