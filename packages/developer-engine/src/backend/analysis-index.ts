import type { BackendRules } from './rules.js';
import type ts from 'typescript';
import type { BackendAnalyzer, BackendSource } from './analyzer.js';
import { digest } from './impact.js';
import { inspectSourceSet, type CheckedSource } from './ownership.js';
import type { TypeScriptAnalysisOptions } from './typescript-resolution.js';
import type { BindingConfig } from './binding-plan.js';

type Checked = Map<string, CheckedSource<ts.SourceFile>>;
type Analysis = ReturnType<typeof inspectSourceSet<ts.SourceFile>>;
type Reason =
  | 'initial'
  | 'unchanged'
  | 'incremental'
  | 'file-set'
  | 'configuration'
  | 'incomplete'
  | 'unsupported'
  | 'capacity';

export interface BackendAnalysisStats {
  reason: Reason;
  analyzed: number;
  reused: number;
  affectedOwners: string[];
}

interface Snapshot {
  key: string;
  hashes: Map<string, string>;
  owners: Map<string, string>;
  reverse: Map<string, Set<string>>;
  checked: Checked;
  complete: boolean;
}

function ownersOf(analysis: Analysis) {
  const owners = new Map<string, string>();
  for (const [path, { owner }] of analysis.files)
    owners.set(path, owner.kind === 'project' ? 'src' : owner.root);
  return owners;
}

function reverseEdges(analysis: Analysis, owners: Map<string, string>) {
  const reverse = new Map<string, Set<string>>();
  for (const [path, { imports }] of analysis.files) {
    for (const { target } of imports) {
      if (target.kind !== 'local') continue;
      const to = owners.get(target.path)!;
      const deps = reverse.get(to) ?? new Set<string>();
      deps.add(owners.get(path)!);
      reverse.set(to, deps);
    }
  }
  return reverse;
}

function plan(
  previous: Snapshot | undefined,
  key: string,
  hashes: Map<string, string>,
  checked: Checked,
): Reason {
  if (!previous) return 'initial';
  if (previous.key !== key) return 'configuration';
  if (!previous.complete) return 'incomplete';
  if (previous.hashes.size !== hashes.size) return 'file-set';
  const affected = new Set<string>();
  for (const [path, hash] of hashes) {
    if (!previous.hashes.has(path)) return 'file-set';
    if (previous.hashes.get(path) === hash) continue;
    if (path.endsWith('.d.ts')) return 'configuration';
    affected.add(previous.owners.get(path)!);
  }
  // Set iteration visits newly discovered importers and terminates on cycles.
  for (const owner of affected) {
    for (const parent of previous.reverse.get(owner) ?? []) affected.add(parent);
  }
  for (const [path, entry] of previous.checked) {
    if (!affected.has(previous.owners.get(path)!)) checked.set(path, entry);
  }
  return affected.size ? 'incremental' : 'unchanged';
}

function complete(analysis: Analysis, count: number) {
  return (
    analysis.files.size === count &&
    !analysis.unresolved.length &&
    ![...analysis.files.values()].some((entry) => entry.diagnostics.length)
  );
}

/** In-process compiler state. No syntax tree or source is serialized. */
export class BackendAnalysisIndex {
  #previous: Snapshot | undefined;
  stats?: BackendAnalysisStats;

  trackRelation(file: string, resource: string) {
    const state = this.#previous;
    const importer = state?.owners.get(file);
    if (!state || !importer) return;
    const owner = 'src/features/' + resource;
    const deps = state.reverse.get(owner) ?? new Set<string>();
    deps.add(importer);
    state.reverse.set(owner, deps);
  }

  analyze(
    sources: readonly BackendSource[],
    analyzer: BackendAnalyzer<ts.SourceFile>,
    options: TypeScriptAnalysisOptions & BackendRules,
    config: BindingConfig | undefined,
    scope: string,
  ) {
    const checked: Checked = new Map();
    const key = digest(JSON.stringify([scope, options, config]));
    const hashes = new Map(sources.map(({ path, source }) => [path, digest(source)]));
    let reason: Reason;
    if (
      options.allowExternalFallback ||
      options.packageTargets ||
      sources.some(({ path }) => !path.endsWith('.ts')) ||
      hashes.size !== sources.length
    )
      reason = 'unsupported';
    else if (
      sources.length > 2048 ||
      sources.reduce((bytes, file) => bytes + Buffer.byteLength(file.source), 0) > 2 * 1024 * 1024
    )
      reason = 'capacity';
    else reason = plan(this.#previous, key, hashes, checked);
    const reused = new Set(checked.keys());
    const cacheable = reason !== 'unsupported' && reason !== 'capacity';
    const rules =
      options.maxMeaningfulLines === undefined
        ? {}
        : { maxMeaningfulLines: options.maxMeaningfulLines };
    let result = inspectSourceSet(sources, analyzer, cacheable ? { ...rules, checked } : rules);
    if (reused.size && !complete(result, sources.length)) {
      // New missing edges make the old dependency closure insufficient.
      reason = 'incomplete';
      for (const path of reused) checked.delete(path);
      reused.clear();
      result = inspectSourceSet(sources, analyzer, { ...rules, checked });
    }
    const owners = ownersOf(result);
    const affected = new Set<string>();
    for (const [path, owner] of owners) if (!reused.has(path)) affected.add(owner);
    if (reason !== 'configuration')
      for (const [path, owner] of this.#previous?.owners ?? [])
        if (!owners.has(path)) affected.add(owner);
    this.stats = {
      reason,
      analyzed: result.files.size - reused.size,
      reused: reused.size,
      affectedOwners: [...affected].sort(),
    };
    this.#previous = cacheable
      ? {
          key,
          hashes,
          owners,
          checked,
          reverse: reverseEdges(result, owners),
          complete: complete(result, sources.length),
        }
      : undefined;
    return result;
  }
}

const indexes = new Map<string, BackendAnalysisIndex>();
export function projectAnalysis(root: string, mode: string) {
  if (mode === 'clear') indexes.delete(root);
  if (mode !== 'memory') return;
  const index = indexes.get(root) ?? new BackendAnalysisIndex();
  indexes.delete(root);
  indexes.set(root, index);
  if (indexes.size > 2) indexes.delete(indexes.keys().next().value!);
  return index;
}
