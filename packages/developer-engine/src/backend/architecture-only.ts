import { readBackendRules } from './rules.js';
import ts from 'typescript';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendImport, BackendSource } from './analyzer.js';
import { untraceableLoader } from './architecture-loaders.js';
import { readArchitectureOptions } from './architecture-packages.js';
import { location } from './declaration.js';
import type { BackendDiagnostic } from './model.js';
import { analyzeBackendSources } from './ownership.js';
import { inspectGoArchitecture } from './go-analyzer.js';
import { inspectPythonArchitecture } from './python-analyzer.js';
import { inspectRustArchitecture } from './rust-analyzer.js';
import { typescriptAnalyzer } from './typescript-analyzer.js';

const script = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const otherLanguage = /\.(?:py|rs|go)$/u;
const ignored = new Set(['node_modules', '.git', '.srijika']);
const maxFiles = 2048;

async function discover(fs: SrijikaProjectFileSystem) {
  const acceptFile = (name: string) => script.test(name) || otherLanguage.test(name);
  const entries = await fs.readDirectory('.', {
    ignoredSymlinkNames: ignored,
    maximumEntries: 16384,
  });
  const files = entries.filter((e) => e.isFile() && acceptFile(e.name)).map((e) => e.name);
  const nested = await fs.walkFiles(['src'], {
    maximumFiles: maxFiles,
    ignoredDirectoryNames: ignored,
    allowIgnoredDirectorySymlinks: true,
    acceptFile: (name) => acceptFile(name) || name === 'package.json',
  });
  for (const file of nested) files.push(file.relativePath);
  if (files.length > maxFiles) throw new Error('Architecture check exceeds the 2048-file limit.');
  if (!files.length)
    throw new Error(
      'No supported JavaScript or TypeScript sources. Select a package with a root script or src/ directory.',
    );
  return files.sort();
}

async function readSources(fs: SrijikaProjectFileSystem, diagnostics: BackendDiagnostic[]) {
  const sources: BackendSource[] = [];
  let total = 0;
  for (const path of await discover(fs)) {
    const nestedPackage = path.endsWith('/package.json');
    if (nestedPackage || otherLanguage.test(path)) {
      diagnostics.push({
        code: 'backend/unsupported',
        file: path,
        start: 0,
        end: 0,
        line: 1,
        column: 1,
        message: nestedPackage
          ? 'Nested package boundary. Check each backend package from its own directory.'
          : 'No analyzer for this language. Check a JavaScript or TypeScript package.',
      });
      continue;
    }
    const content = await fs.readText(path, 256 * 1024);
    total += content.size;
    if (total > 16 * 1024 * 1024) throw new Error('Backend sources exceed the 16 MiB scan limit.');
    sources.push({ path, source: content.source });
  }
  return sources;
}

function unsupportedReferences(tree: ts.SourceFile, diagnostics: BackendDiagnostic[]) {
  for (const ref of tree.referencedFiles) {
    const { line, character } = tree.getLineAndCharacterOfPosition(ref.pos);
    diagnostics.push({
      code: 'backend/unsupported',
      file: tree.fileName,
      start: ref.pos,
      end: ref.end,
      line: line + 1,
      column: character + 1,
      message: 'Use an explicit type import instead of a triple-slash path reference.',
    });
  }
  const unsupported = untraceableLoader(tree);
  function visit(node: ts.Node) {
    if (unsupported(node)) {
      diagnostics.push({
        ...location(node),
        code: 'backend/unsupported',
        message: 'This module loader cannot be traced. Use a literal import or require call.',
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

function unknownEdge(ref: BackendImport): BackendDiagnostic {
  const { specifier, target } = ref;
  if (specifier === null)
    return {
      ...ref.location,
      code: 'backend/unsupported',
      message: 'Computed module reference. Use a literal import or require call.',
    };
  const ambiguous = target.kind === 'ambiguous';
  return {
    ...ref.location,
    code: ambiguous ? 'backend/ambiguous' : 'backend/unresolved',
    message:
      (ambiguous ? 'Choose a single local target for ' : 'Unable to resolve local reference ') +
      JSON.stringify(specifier) +
      '.',
  };
}

export async function inspectBackendArchitecture(
  root: string,
  target?: 'typescript' | 'rust' | 'go' | 'python',
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  if (target === 'python') return inspectPythonArchitecture(fs);
  if (target === 'rust') return inspectRustArchitecture(fs);
  if (target === 'go') return inspectGoArchitecture(fs);
  if (target === undefined && !(await fs.isRegularFile('package.json'))) {
    const [rust, module, workspace] = await Promise.all([
      fs.isRegularFile('Cargo.toml'),
      fs.isRegularFile('go.mod'),
      fs.isRegularFile('go.work'),
    ]);
    if (rust && (module || workspace))
      throw new Error('Multiple native manifests. Choose --target go or --target rust.');
    if (rust) return inspectRustArchitecture(fs);
    if (module || workspace) return inspectGoArchitecture(fs);
  }
  return inspectTypeScriptArchitecture(fs);
}

export async function inspectTypeScriptArchitecture(
  fs: SrijikaProjectFileSystem,
  onSource?: (path: string, source: string) => void,
) {
  const diagnostics: BackendDiagnostic[] = [];
  const sources = await readSources(fs, diagnostics);
  if (onSource) for (const { path, source } of sources) onSource(path, source);
  const analyzer = typescriptAnalyzer(await readArchitectureOptions(fs));
  analyzer.featureEntries = ['public.ts'];
  const analysis = analyzeBackendSources(sources, analyzer, {
    ...(await readBackendRules(fs, onSource)),
    includeRootEntries: true,
  });
  diagnostics.push(...analysis.diagnostics);
  const violations = new Set(
    analysis.diagnostics
      .filter((d) => d.code === 'backend/import')
      .map((d) => d.file + ':' + d.start),
  );
  for (const ref of analysis.unresolved) {
    if (!violations.has(ref.location.file + ':' + ref.location.start))
      diagnostics.push(unknownEdge(ref));
  }
  const dependencies: BackendImport[] = [];
  const files = Array.from(analysis.files, ([path, facts]) => {
    if (!facts.diagnostics.length) unsupportedReferences(facts.tree, diagnostics);
    for (const edge of facts.imports) dependencies.push(edge);
    return { path, owner: facts.owner, meaningfulLines: facts.meaningfulLines.length };
  });
  diagnostics.sort((a, b) => (a.file === b.file ? a.start - b.start : a.file < b.file ? -1 : 1));
  return { mode: 'architecture-only' as const, files, dependencies, diagnostics };
}
