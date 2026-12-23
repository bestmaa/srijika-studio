import { readBackendRules } from './rules.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendAnalyzer, BackendSource } from './analyzer.js';
import { checkGoCycles } from './go-cycles.js';
import { goOptions } from './go-options.js';
import { indexPackages, logicalPackage } from './go-packages.js';
import { goResolver } from './go-resolver.js';
import { parseGo, type GoSyntax } from './go-syntax.js';
import { readGoWorkspace, type GoManifestObserver } from './go-workspace.js';
import type { SourceLocation } from './model.js';
import { analyzeBackendSources } from './ownership.js';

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
  const active: BackendSource[] = [];
  for (const source of workspace.sources) {
    const parsed = parseGo(source, options);
    if (!parsed) continue;
    syntax.set(source.path, parsed);
    active.push(source);
  }
  selected?.selection?.assertActive(syntax.keys());
  const diagnostics = [...workspace.diagnostics];
  if (!active.length && !diagnostics.length)
    throw new Error(
      'No active Go sources. Check the module directory, build tags and test selection.',
    );
  const packages = indexPackages(syntax, diagnostics, workspace.root);
  const { resolve, dependencies, imports } = goResolver(
    workspace,
    packages,
    diagnostics,
    selected?.selection,
  );
  for (const [path, tree] of syntax) resolve(path, tree);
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
  const analysis = analyzeBackendSources(active, analyzer, await readBackendRules(fs, observe));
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
  return { report, workspace, syntax };
}
