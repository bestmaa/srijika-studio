import { createHash } from 'node:crypto';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { checkGoSources, type GoChecks } from './go-analyzer.js';
import { goOptions } from './go-options.js';
import { directory } from './go-packages.js';
import type { GoResolutionFacts } from './go-resolver.js';
import { parseGo, type GoSyntax } from './go-syntax.js';
import { readGoWorkspace, type GoWorkspace } from './go-workspace.js';
import { privateCacheFile } from './impact-cache-storage.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';
import { readBackendRules } from './rules.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
type SavedCheck = {
  tree: GoSyntax;
  resolved: GoResolutionFacts;
  diagnostics: BackendDiagnostic[];
  shared: [string, [string, SourceLocation][]][];
};
type Snapshot = Map<string, [string, SavedCheck | null]>;

function restore(text: string, key: string): Snapshot {
  if (!text) return new Map();
  try {
    const envelope: unknown = JSON.parse(text);
    if (
      Array.isArray(envelope) &&
      envelope.length === 2 &&
      typeof envelope[1] === 'string' &&
      envelope[0] === hash(key + envelope[1])
    ) {
      const entries = JSON.parse(envelope[1]) as [string, [string, SavedCheck | null]][];
      if (entries.length <= 2048) return new Map(entries);
    }
  } catch {
    // A partial write or an obsolete format must never suppress a check.
  }
  return new Map();
}

// For unchanged manifests, all possible local directories for an import
// are stable. Include missing directories so additions, removals and new
// ambiguities invalidate the same importers, even across module boundaries.
function affected(workspace: GoWorkspace, previous: Snapshot, hashes: Map<string, string>) {
  const dirty = new Set<string>();
  const callers = new Map<string, Set<string>>();
  for (const [path, sum] of hashes) {
    if (previous.get(path)?.[0] !== sum) dirty.add(directory(path));
  }
  for (const path of previous.keys()) if (!hashes.has(path)) dirty.add(directory(path));
  if (!dirty.size) return dirty;
  let count = 0;
  for (const [path, [, saved]] of previous) {
    const from = directory(path);
    if (!saved || dirty.has(from)) continue;
    for (const { specifier } of saved.tree.imports) {
      const result = workspace.resolve(path, specifier, true);
      if (result.kind === 'external') continue;
      for (const to of result.directories) {
        // Excessive candidate fan-out falls back to the bounded full check.
        if (++count > 65536) return new Set([...hashes.keys()].map(directory));
        const incoming = callers.get(to) ?? new Set<string>();
        incoming.add(from);
        callers.set(to, incoming);
      }
    }
  }
  // Set iteration visits newly added members once, including in cycles.
  for (const dir of dirty) for (const caller of callers.get(dir) ?? []) dirty.add(caller);
  return dirty;
}

function saveChecks(hashes: Map<string, string>, checks: GoChecks, key: string) {
  const entries: string[] = [];
  let size = 0;
  for (const [path, sum] of hashes) {
    const file = checks.checked.get(path);
    // Invalid specifiers can contain credentials. Do not persist their text.
    if (
      checks.resolved.get(path)?.diagnostics.some((issue) => issue.code === 'backend/unsupported')
    )
      return;
    const saved: SavedCheck | null = file
      ? {
          tree: file.facts.tree,
          resolved: checks.resolved.get(path)!,
          diagnostics: file.diagnostics,
          shared: Array.from(file.shared, ([from, edges]) => [from, [...edges]]),
        }
      : null;
    const entry = JSON.stringify([path, [sum, saved]]);
    if ((size += entry.length) > 8 * 1024 * 1024) return;
    entries.push(entry);
  }
  const body = '[' + entries.join(',') + ']';
  return JSON.stringify([hash(key + body), body]);
}

export async function inspectGoIncremental(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const project = 'go-' + hash(fs.root);
  const inputs: string[] = [];
  const observe = (path: string, text: string) => {
    inputs.push(path + ':' + hash(text));
  };
  const [workspace, options, rules, disk] = await Promise.all([
    readGoWorkspace(fs, observe),
    goOptions(fs, observe),
    readBackendRules(fs, observe),
    privateCacheFile(project, false).catch(() => undefined),
  ]);
  // Bump the format whenever parsing, ownership or resolution semantics change.
  const key = hash(JSON.stringify(['go-check-v1', project, inputs.sort()]));
  const previous = restore(disk?.original ?? '', key);
  const hashes = new Map(workspace.sources.map(({ path, source }) => [path, hash(source)]));
  const dirty = affected(workspace, previous, hashes);
  const checks: GoChecks = { checked: new Map(), resolved: new Map() };
  const syntax = new Map<string, GoSyntax>();
  const checked = new Set<string>();
  const reused = new Set<string>();
  for (const source of workspace.sources) {
    const { path } = source;
    const dir = directory(path);
    if (dirty.has(dir)) {
      const tree = parseGo(source, options);
      if (!tree) continue;
      syntax.set(path, tree);
      checked.add(dir || '.');
      continue;
    }
    const saved = previous.get(path)![1];
    if (!saved) continue;
    const { tree, resolved, diagnostics, shared } = saved;
    syntax.set(path, tree);
    reused.add(dir || '.');
    checks.resolved.set(path, resolved);
    checks.checked.set(path, {
      facts: {
        tree,
        location: tree.location,
        meaningfulLines: tree.meaningfulLines,
        diagnostics: tree.diagnostics,
        imports: resolved.imports,
      },
      diagnostics,
      shared: new Map(shared.map(([name, edges]) => [name, new Map(edges)])),
      unresolved: resolved.imports.filter(
        ({ target }) => target.kind === 'unresolved' || target.kind === 'ambiguous',
      ),
    });
  }
  const report = checkGoSources(workspace, syntax, rules, undefined, checks);
  const body = disk && dirty.size ? saveChecks(hashes, checks, key) : undefined;
  const persistence = !dirty.size
    ? 'unchanged'
    : disk && body
      ? await disk.save(body).catch(() => 'unavailable' as const)
      : 'unavailable';
  return {
    ...report,
    incremental: {
      checkedPackages: [...checked].sort(),
      reusedPackages: [...reused].sort(),
      persistence,
    },
  };
}
