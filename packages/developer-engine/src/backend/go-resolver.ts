import type { BackendImport, ImportTarget } from './analyzer.js';
import { directory, visibility, type GoPackage } from './go-packages.js';
import type { GoSelection } from './go-selection.js';
import type { GoSyntax } from './go-syntax.js';
import type { readGoWorkspace } from './go-workspace.js';
import type { BackendDiagnostic } from './model.js';

type Workspace = Awaited<ReturnType<typeof readGoWorkspace>>;
export type GoEdge = BackendImport & { alias?: string };

export function goResolver(
  workspace: Workspace,
  packages: Map<string, GoPackage>,
  diagnostics: BackendDiagnostic[],
  selection?: GoSelection,
) {
  const dependencies: GoEdge[] = [];
  const imports = new Map<string, GoEdge[]>();
  let count = 0;
  let bindings = 0;
  function checkBudget() {
    if (count > 65536) throw new Error('Go architecture check exceeds 65536 edges.');
    if (bindings > 65536) throw new Error('Go architecture check exceeds 65536 imported names.');
  }
  function reuse(path: string, prior: GoResolutionFacts) {
    count += prior.edges;
    bindings += prior.bindings;
    checkBudget();
    imports.set(path, prior.imports);
    for (const entry of prior.imports) dependencies.push(entry);
    for (const issue of prior.diagnostics) diagnostics.push(issue);
  }
  function resolve(path: string, tree: GoSyntax, capture?: Map<string, GoResolutionFacts>) {
    const before = { count, bindings, issues: diagnostics.length };
    const source = packages.get(directory(path));
    const declared = source?.names.has(tree.name) ? source.exports : new Set(tree.exports);
    const names = new Set<string>();
    const defaults = new Set<string>();
    const edges: GoEdge[] = [];
    imports.set(path, edges);
    for (const ref of tree.imports) {
      const { specifier, alias, location } = ref;
      const report = (code: string, message: string) =>
        diagnostics.push({ ...location, code, message });
      function edge(target: ImportTarget) {
        count +=
          target.kind === 'ambiguous' || target.kind === 'unresolved'
            ? Math.max(1, target.candidates.length)
            : 1;
        checkBudget();
        const entry = {
          location,
          specifier,
          target,
          typeOnly: false,
          ...(path.endsWith('_test.go') && { testOnly: true }),
          ...(alias && { alias }),
        };
        edges.push(entry);
        dependencies.push(entry);
      }
      function bind(name: string) {
        if (name === '_' || name === '.') return;
        bindings++;
        checkBudget();
        if (names.has(name) || declared.has(name))
          report(
            'backend/ambiguous',
            'Conflicting Go declarations for ' + name + '. Use distinct aliases.',
          );
        names.add(name);
      }
      if (alias) bind(alias);
      if (!valid(specifier)) {
        report(
          'backend/unsupported',
          'Use an absolute Go package import path with canonical segments.',
        );
        edge({ kind: 'unresolved', candidates: [] });
        continue;
      }
      const result = workspace.resolve(path, specifier);
      if (result.kind === 'external') {
        if (!alias) {
          if (defaults.has(specifier))
            report('backend/ambiguous', 'Repeated unaliased Go import ' + specifier + '.');
          defaults.add(specifier);
        }
        if (specifier.split('/').includes('internal')) {
          const message = visibility(
            path,
            'external.go',
            workspace.importPath(path),
            specifier,
            workspace.root,
          );
          if (message || specifier.startsWith('internal/'))
            report('backend/import', message ?? 'Go standard library internals are private.');
        }
        edge({ kind: 'external' });
        continue;
      }
      const dirs = [...new Set(result.directories)];
      const found = dirs.flatMap((dir) => packages.get(dir) ?? []);
      const candidates = found.flatMap((pkg) => pkg.files).sort();
      if (
        result.kind === 'ambiguous' ||
        found.length > 1 ||
        found.some((pkg) => pkg.names.size > 1)
      ) {
        report(
          'backend/ambiguous',
          'Multiple Go packages can satisfy ' +
            specifier +
            '. Check module replacements and build tags.' +
            (selection ? ' Include all candidates in checkPackages or run a full check.' : ''),
        );
        edge({ kind: 'ambiguous', candidates });
        continue;
      }
      const pkg = found[0];
      if (!pkg) {
        report(
          'backend/unresolved',
          'No active non-test Go source for ' +
            specifier +
            '. Check package paths and build tags.' +
            (selection
              ? ' Include the local dependency in checkPackages or run a full check.'
              : ''),
        );
        edge({ kind: 'unresolved', candidates: [] });
        continue;
      }
      const [name] = pkg.names;
      if (!alias && name) bind(name);
      if (alias === '.') for (const symbol of pkg.exports) bind(symbol);
      if (name === 'main') report('backend/import', 'A Go command package cannot be imported.');
      const first = candidates[0]!;
      if (
        directory(path) === directory(first) &&
        !(path.endsWith('_test.go') && tree.name === name + '_test')
      )
        report('backend/import', 'A Go package cannot import itself.');
      const message = visibility(
        path,
        first,
        workspace.importPath(path),
        specifier,
        workspace.root,
      );
      if (message) report('backend/import', message);
      for (const candidate of candidates) edge({ kind: 'local', path: candidate });
    }
    capture?.set(path, {
      edges: count - before.count,
      bindings: bindings - before.bindings,
      imports: edges,
      diagnostics: diagnostics.slice(before.issues),
    });
  }
  return { resolve, reuse, imports, dependencies };
}

export interface GoResolutionFacts {
  edges: number;
  bindings: number;
  imports: GoEdge[];
  diagnostics: BackendDiagnostic[];
}

function valid(path: string) {
  return (
    !!path &&
    path.length <= 1024 &&
    !/[\s\\:@\p{Cc}]/u.test(path) &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}
