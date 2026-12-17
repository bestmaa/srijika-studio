import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendAnalyzer, BackendImport, ImportTarget } from './analyzer.js';
import { analyzeBackendSources } from './ownership.js';
import { logicalPath, rustModules, type Module } from './rust-modules.js';
import { rustOptions } from './rust-options.js';
import { rustResolver } from './rust-resolver.js';
import { starterMacro } from './rust-starter.js';
import { parseRust, type RustRef, type RustSyntax } from './rust-syntax.js';
import { readRustWorkspace } from './rust-workspace.js';

type Edges = Map<BackendImport, { from: Module; to?: Module }>;

function rustAnalyzer(
  syntax: Map<string, RustSyntax>,
  files: Map<string, Module>,
  edges: Edges,
): BackendAnalyzer<RustSyntax> {
  const imports = new Map<string, BackendImport[]>();
  for (const edge of edges.keys()) {
    const file = edge.location.file;
    const list = imports.get(file) ?? [];
    list.push(edge);
    imports.set(file, list);
  }
  return {
    language: 'rust',
    publicEntries: ['mod.rs'],
    featureEntries: ['mod.rs'],
    modulePath(file, edge, side) {
      const scope = edge && side ? edges.get(edge)?.[side] : undefined;
      return logicalPath(scope ?? files.get(file)!);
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
}

export async function inspectRustArchitecture(fs: SrijikaProjectFileSystem) {
  const [workspace, options] = await Promise.all([readRustWorkspace(fs), rustOptions(fs)]);
  return traceRust(workspace, options).report;
}

export function traceRust(
  workspace: Awaited<ReturnType<typeof readRustWorkspace>>,
  options: Awaited<ReturnType<typeof rustOptions>>,
  integration?: ReadonlySet<string>,
) {
  if (!workspace.sources.length)
    throw new Error('No Rust sources. Select a Cargo workspace or a package with .rs files.');
  const test = new Set([...options.cfg, 'test']);
  const syntax = new Map(
    workspace.sources.map((input) => [
      input.path,
      parseRust(input, integration?.has(input.path) ? test : options.cfg),
    ]),
  );
  const { files, scopes, roots, diagnostics, declarations } = rustModules(workspace.crates, syntax);
  const resolve = rustResolver(roots);
  const source = new Map(workspace.sources.map((item) => [item.path, item.source]));
  const edges: Edges = new Map();
  const explicit = new Set<BackendImport>();
  function edge(ref: RustRef, from: Module, target: ImportTarget, to?: Module) {
    const specifier =
      (ref.absolute ? '::' : '') + ref.segments.join('::') + (ref.kind === 'macro' ? '!' : '');
    if (edges.size >= 65536) throw new Error('Rust architecture check exceeds 65536 edges.');
    const dependency = { location: ref.location, specifier, target, typeOnly: false };
    edges.set(dependency, { from, ...(to && { to }) });
    return dependency;
  }
  for (const [ref, from] of scopes) {
    const location = ref.location;
    const result = resolve(from, ref);
    if (result.kind === 'private' || result.kind === 'missing') {
      diagnostics.push({
        ...location,
        code: result.kind === 'private' ? 'backend/rust-visibility' : 'backend/unresolved',
        message: result.message,
      });
      if (result.module)
        edge(ref, from, { kind: 'local', path: result.module.file }, result.module);
      else edge(ref, from, { kind: 'unresolved', candidates: [] });
      continue;
    }
    if (result.kind === 'local')
      edge(ref, from, { kind: 'local', path: result.module.file }, result.module);
    if (ref.kind !== 'macro' && result.kind !== 'uncertain') {
      if (result.kind === 'external') edge(ref, from, { kind: 'external' });
      continue;
    }
    const key = location.file + ':' + location.line;
    const targets = options.targets(key);
    if (
      !targets &&
      from.crate.starter &&
      result.kind === 'external' &&
      starterMacro(ref, syntax.get(from.file)!, source.get(from.file)!, from.crate.starter)
    ) {
      edge(ref, from, { kind: 'external' });
      continue;
    }
    if (!targets) {
      diagnostics.push({
        ...location,
        code: 'backend/rust-edge',
        message:
          'Cannot infer all dependencies at ' +
          key +
          '. Declare the local targets in srijika.rust.json.',
      });
      edge(ref, from, { kind: 'unresolved', candidates: [] });
      continue;
    }
    if (!targets.length && result.kind === 'external') edge(ref, from, { kind: 'external' });
    for (const path of targets) {
      const destination = files.get(path);
      if (!destination) {
        diagnostics.push({
          ...location,
          code: 'backend/unresolved',
          message: 'Explicit target must be an active Rust file: ' + path,
        });
        continue;
      }
      explicit.add(edge(ref, from, { kind: 'local', path }, destination));
    }
    if (result.kind === 'uncertain' && result.module)
      edge(ref, from, { kind: 'local', path: result.module.file }, result.module);
  }
  const active = workspace.sources.filter((source) => files.has(source.path));
  const analysis = analyzeBackendSources(active, rustAnalyzer(syntax, files, edges));
  diagnostics.push(...analysis.diagnostics, ...options.stale());
  const order = (a: { file: string; start: number }, b: { file: string; start: number }) =>
    a.file === b.file ? a.start - b.start : a.file < b.file ? -1 : 1;
  const dependencies = [...declarations, ...edges.keys()].sort((a, b) =>
    order(a.location, b.location),
  );
  const report = {
    mode: 'architecture-only' as const,
    files: Array.from(analysis.files, ([path, facts]) => ({
      path,
      owner: facts.owner,
      meaningfulLines: facts.meaningfulLines.length,
    })),
    dependencies,
    diagnostics: diagnostics.sort(order),
  };
  return { report, active, syntax, explicit, modules: new Set(declarations) };
}
