import { readBackendRules, type BackendRules } from './rules.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendAnalyzer } from './analyzer.js';
import { checkGoCycles } from './go-cycles.js';
import { goOptions } from './go-options.js';
import { indexPackages, logicalPackage } from './go-packages.js';
import { goResolver, type GoResolutionFacts } from './go-resolver.js';
import { parseGo, type GoSyntax } from './go-syntax.js';
import { readGoWorkspace, type GoManifestObserver, type GoWorkspace } from './go-workspace.js';
import type { SourceLocation } from './model.js';
import type { GoSelection } from './go-selection.js';
import { inspectSourceSet, type CheckedSource } from './ownership.js';

const order = (a: SourceLocation, b: SourceLocation) =>
  a.file === b.file ? a.start - b.start : a.file < b.file ? -1 : 1;

export async function inspectGoArchitecture(fs: SrijikaProjectFileSystem) {
  return (await analyzeGoProject(fs)).report;
}

// Scoping is a separate entry point. Impact, generation, the editor and
// ordinary workspace checks always inspect the full configured build.
export async function inspectGoPackages(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const options = await goOptions(fs);
  if (!options.selection)
    throw new Error('Set checkPackages in srijika.go.json before using --check-packages.');
  const { report } = await analyzeGoProject(fs, undefined, options);
  return { ...report, checkPackages: options.selection.patterns };
}

export async function analyzeGoProject(
  fs: SrijikaProjectFileSystem,
  observe?: GoManifestObserver,
  selected?: Awaited<ReturnType<typeof goOptions>>,
) {
  const [workspace, options] = await Promise.all([
    readGoWorkspace(fs, observe, selected?.selection),
    selected ?? goOptions(fs, observe),
  ]);
  const syntax = new Map<string, GoSyntax>();
  for (const source of workspace.sources) {
    const parsed = parseGo(source, options);
    if (!parsed) continue;
    syntax.set(source.path, parsed);
  }
  selected?.selection?.assertActive(syntax.keys());
  const report = checkGoSources(
    workspace,
    syntax,
    await readBackendRules(fs, observe),
    selected?.selection,
  );
  return { report, workspace, syntax };
}

export interface GoChecks {
  resolved: Map<string, GoResolutionFacts>;
  checked: Map<string, CheckedSource<GoSyntax>>;
}

export function checkGoSources(
  workspace: GoWorkspace,
  syntax: Map<string, GoSyntax>,
  rules: BackendRules,
  selection?: GoSelection,
  checks?: GoChecks,
) {
  const active = workspace.sources.filter(({ path }) => syntax.has(path));
  const diagnostics = [...workspace.diagnostics];
  if (!active.length && !diagnostics.length)
    throw new Error(
      'No active Go sources. Check the module directory, build tags and test selection.',
    );
  const packages = indexPackages(syntax, diagnostics, workspace.root);
  const { resolve, reuse, dependencies, imports } = goResolver(
    workspace,
    packages,
    diagnostics,
    selection,
  );
  for (const [path, tree] of syntax) {
    const earlier = checks?.resolved.get(path);
    if (earlier) reuse(path, earlier);
    else resolve(path, tree, checks?.resolved);
  }
  const analyzer: BackendAnalyzer<GoSyntax> = {
    language: 'go',
    publicEntries: ['package.go'],
    featureEntries: ['package.go'],
    modulePath(path) {
      return logicalPackage(path, workspace.root(path), syntax.get(path)?.name === 'main');
    },
    analyze({ path }) {
      const tree = syntax.get(path)!;
      return {
        tree,
        location: tree.location,
        meaningfulLines: tree.meaningfulLines,
        diagnostics: tree.diagnostics,
        imports: imports.get(path) ?? [],
      };
    },
  };
  const analysis = inspectSourceSet(active, analyzer, {
    ...rules,
    ...(checks && { checked: checks.checked }),
  });
  checkGoCycles(dependencies, diagnostics);
  // One import can fan out to many source files with the same ownership violation.
  const seen = new Set<string>();
  const unique = [...diagnostics, ...analysis.diagnostics].filter((d) => {
    const key = JSON.stringify([d.file, d.start, d.code, d.message]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const report = {
    mode: 'architecture-only' as const,
    files: Array.from(analysis.files, ([path, facts]) => ({
      path,
      owner: facts.owner,
      meaningfulLines: facts.meaningfulLines.length,
      package: facts.tree.name,
    })),
    dependencies: dependencies.sort((a, b) => order(a.location, b.location)),
    diagnostics: unique.sort(order),
  };
  return report;
}
