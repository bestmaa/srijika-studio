import { readBackendRules } from './rules.js';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendAnalyzer, BackendImport } from './analyzer.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';
import { analyzeBackendSources } from './ownership.js';
import { logicalPythonSource, pythonResolver } from './python-resolver.js';
import { parsePython, type PythonSyntax } from './python-syntax.js';
import { pythonEdges, pythonSources } from './python-workspace.js';

const order = (a: SourceLocation, b: SourceLocation) =>
  a.file === b.file ? a.start - b.start : a.file < b.file ? -1 : 1;

function cycles(imports: Map<string, BackendImport[]>, diagnostics: BackendDiagnostic[]) {
  const visited = new Set<string>();
  const active = new Set<string>();
  const reported = new Set(
    diagnostics.filter((d) => d.code === 'backend/shared-cycle').map((d) => d.file + ':' + d.start),
  );
  function visit(file: string) {
    if (visited.has(file)) return;
    visited.add(file);
    active.add(file);
    for (const { target, location, typeOnly } of imports.get(file) ?? []) {
      if (typeOnly || target.kind !== 'local') continue;
      if (active.has(target.path)) {
        if (!reported.has(file + ':' + location.start))
          diagnostics.push({
            ...location,
            code: 'backend/python-cycle',
            message: 'Runtime import closes a Python module cycle. Extract the common dependency.',
          });
      } else visit(target.path);
    }
    active.delete(file);
  }
  for (const file of imports.keys()) visit(file);
}

export async function inspectPythonArchitecture(fs: SrijikaProjectFileSystem) {
  const [sources, edges] = await Promise.all([pythonSources(fs), pythonEdges(fs)]);
  const syntax = new Map<string, PythonSyntax>();
  let references = 0;
  for (const source of sources) {
    const parsed = parsePython(source);
    references += parsed.refs.length;
    if (references > 65536) throw new Error('Python architecture check exceeds 65536 imports.');
    syntax.set(source.path, parsed);
  }
  const diagnostics: BackendDiagnostic[] = [];
  const resolve = pythonResolver(syntax, edges, diagnostics);
  const imports = new Map<string, BackendImport[]>();
  const analyzer: BackendAnalyzer<PythonSyntax> = {
    language: 'python',
    publicEntries: ['__init__.py'],
    featureEntries: ['__init__.py'],
    modulePath: logicalPythonSource,
    analyze({ path }) {
      const tree = syntax.get(path)!;
      const refs = tree.diagnostics.length ? [] : tree.refs.flatMap((ref) => resolve(path, ref));
      imports.set(path, refs);
      return {
        tree,
        location: tree.location,
        meaningfulLines: tree.meaningfulLines,
        diagnostics: tree.diagnostics,
        imports: refs,
      };
    },
  };
  const result = analyzeBackendSources(sources, analyzer, await readBackendRules(fs));
  diagnostics.push(...result.diagnostics, ...edges.stale());
  cycles(imports, diagnostics);
  const physical = new Map<string, string>();
  const files = Array.from(result.files, ([path, facts]) => {
    const owner = { ...facts.owner };
    if (owner.kind !== 'project') {
      // Project the common src/ convention back to the package's physical owner.
      const { root, source } = logicalPythonSource(path);
      const family = source.split('/').slice(1, 3).join('/');
      const logical = root + '/' + family;
      const prefix = path.slice(0, path.indexOf(family));
      if (physical.has(logical) && physical.get(logical) !== prefix) {
        diagnostics.push({
          ...facts.location,
          code: 'backend/ambiguous',
          message: 'Use a single Python owner directory with or without the src prefix.',
        });
      } else physical.set(logical, prefix);
      owner.root = prefix + owner.root.slice(root.length + (root ? 1 : 0) + 'src/'.length);
    }
    return {
      path,
      owner,
      meaningfulLines: facts.meaningfulLines.length,
      exports: [...facts.tree.exports].sort(),
    };
  });
  const dependencies = [...imports.values()].flat().sort((a, b) => order(a.location, b.location));
  return {
    mode: 'architecture-only' as const,
    files,
    dependencies,
    diagnostics: diagnostics.sort(order),
  };
}
