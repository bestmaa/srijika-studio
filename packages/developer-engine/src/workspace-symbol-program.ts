import { posix } from 'node:path';
import ts from 'typescript';
import { indexWorkspace } from './workspace-graph.js';
import type { WorkspaceGraph, WorkspaceGraphNode } from './workspace-graph-model.js';

const script = /\.[cm]?[jt]sx?$/i;
const generated = /(?:^|\/)(?:__generated__|generated)\/|\.generated\.|\.d\.[cm]?ts$/i;
const restricted =
  /(?:^|\/)(?:\.|(?:credentials?|secrets?|private|passwords?|tokens?|keys?)(?:[./_-]|$))|[\\:\0\r\n]/iu;

export interface Script {
  node: WorkspaceGraphNode;
  text: string;
}

function importMap(graph: WorkspaceGraph, files: Map<string, Script>, warnings: Set<string>) {
  const paths = new Map([...files].map(([path, file]) => [file.node.id, path]));
  const entries = new Map<string, string>();
  for (const edge of graph.edges)
    if (edge.kind === 'package' && edge.reason === 'Exports public entry')
      entries.set(edge.from, edge.to);
  const targets = new Map<string, string | null>();
  for (const edge of graph.edges) {
    if (edge.reason !== 'Imports module' && edge.reason !== 'Imports public package entry')
      continue;
    const from = paths.get(edge.from),
      to = paths.get(entries.get(edge.to) ?? edge.to);
    if (!from || !to || edge.location.start === undefined) continue;
    const key = from + ':' + edge.location.start;
    if (targets.has(key) && targets.get(key) !== to) {
      targets.set(key, null);
      warnings.add('ambiguous-import');
    } else targets.set(key, to);
  }
  return targets;
}

function programFor(graph: WorkspaceGraph, files: Map<string, Script>, warnings: Set<string>) {
  const imports = importMap(graph, files, warnings);
  // The compiler sees only the graph snapshot and its approved import edges.
  // No filesystem fallback, project plugins, type roots or emit.
  const host: ts.CompilerHost = {
    getSourceFile(path, language) {
      const file = files.get(path);
      if (file) return ts.createSourceFile(path, file.text, language, true);
    },
    readFile: (path) => files.get(path)?.text,
    fileExists: (path) => files.has(path),
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '',
    getCanonicalFileName: (path) => path,
    getNewLine: () => '\n',
    useCaseSensitiveFileNames: () => true,
    writeFile: () => {
      throw new Error('Symbol lookup is read only.');
    },
    resolveModuleNameLiterals(names, file, _redirect, _options, source) {
      return names.map((name) => {
        const path = imports.get(file + ':' + name.getStart(source));
        if (!path) warnings.add('unresolved-module');
        return {
          resolvedModule: path
            ? { resolvedFileName: path, extension: posix.extname(path) }
            : undefined,
        };
      });
    },
    resolveTypeReferenceDirectiveReferences(names) {
      if (names.length) warnings.add('unresolved-module');
      return names.map(() => ({ resolvedTypeReferenceDirective: undefined }));
    },
  };
  return ts.createProgram(
    [...files.keys()],
    {
      noLib: true,
      types: [],
      allowJs: true,
      checkJs: true,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.Preserve,
      moduleDetection: ts.ModuleDetectionKind.Force,
    },
    host,
  );
}

export async function symbolProgram(root: string, revision?: string) {
  const sources = new Map<string, string>();
  const warnings = new Set<string>();
  let remaining = 8 * 1024 * 1024;
  const { graph } = await indexWorkspace(root, {}, (app, path, text) => {
    const file = app.root + '/' + path;
    if (!script.test(file)) return;
    if (restricted.test(file) || file.includes('#')) {
      warnings.add('restricted-source');
      return;
    }
    if (
      generated.test(file) ||
      /@generated\b|automatically generated/i.test(text.slice(0, 512)) ||
      (/(?:^|\/)client\.(?:mjs|ts)$/.test(file) && text.includes('function createClient('))
    ) {
      warnings.add('generated-source');
      return;
    }
    remaining -= Buffer.byteLength(text);
    if (remaining < 0 || sources.size >= 1024)
      throw new Error('Symbol context exceeds 1024 scripts or 8 MiB. Use file context.');
    sources.set(file, text);
  });
  if (revision !== undefined && revision !== graph.revision)
    throw new Error('Stale symbol revision. Repeat the first page.');
  if (graph.requiresFullVerification) warnings.add('incomplete-graph');
  const files = new Map<string, Script>();
  for (const node of graph.nodes) {
    if (!node.id.startsWith(node.app + '::file/')) continue;
    const text = sources.get(node.location.file);
    if (text !== undefined) files.set('/' + node.location.file, { node, text });
  }
  const program = programFor(graph, files, warnings);
  if (program.getSyntacticDiagnostics().length) warnings.add('syntax-errors');
  return { program, files, warnings, graph };
}

export type SymbolProgram = Awaited<ReturnType<typeof symbolProgram>>;
