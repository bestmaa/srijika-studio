import { posix } from 'node:path';
import ts from 'typescript';
import { sourceKind } from './backend/context-source.js';
import {
  digest,
  sourceAt,
  type ImpactNode,
  type ImpactPart,
  type ImpactLocation,
} from './backend/impact.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { webManifest, webSnapshot } from './web-bindings.js';

interface Use {
  from: ImpactNode;
  to: string;
  reason: string;
}
const key = (path: string, name: string) => 'web/' + path + '#' + name;
function at(file: ts.SourceFile, node: ts.Node) {
  const p = file.getLineAndCharacterOfPosition(node.getStart());
  return sourceAt(file.fileName, p.line + 1, p.character + 1);
}

function importsOf(
  files: Map<string, ts.SourceFile>,
  modules: Set<string>,
  warn: (file: string, reason: string) => void,
) {
  // Resolve local identifier identity only. No ambient types, plugins or disk fallback.
  const program = ts.createProgram(
    [...files.keys()],
    { noResolve: true, noLib: true, allowJs: true, types: [] },
    {
      getSourceFile: (path) => files.get(path),
      fileExists: (path) => files.has(path),
      readFile: (path) => files.get(path)?.text,
      getDefaultLibFileName: () => '',
      writeFile: () => {
        throw new Error('Read only.');
      },
      getCurrentDirectory: () => '/',
      resolveModuleNames: (names) => names.map(() => undefined),
      getDirectories: () => [],
      getCanonicalFileName: (n) => n,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
    },
  );
  const checker = program.getTypeChecker(),
    uses = new Map<string, Use[]>();
  let count = 0;
  for (const [path, file] of files) {
    const imported = new Map<ts.Symbol, string>();
    const localImports = new Map<string, string>();
    const kind = sourceKind(path);
    function record(to: string, owner: string, loc: ImpactLocation, reason: string) {
      if (++count > 32768) throw new Error('Too many web references.');
      const entries = uses.get(to) ?? [];
      entries.push({
        to,
        from: { id: key(path, owner), label: owner || posix.basename(path), kind, location: loc },
        reason,
      });
      uses.set(to, entries);
    }
    function resolve(specifier: string) {
      if (!specifier.startsWith('.')) return;
      const literal = posix.join(posix.dirname(path), specifier),
        base = literal.replace(/\.[cm]?js$/u, '');
      const paths = [
        ...new Set([
          literal,
          ...[
            '.ts',
            '.tsx',
            '.js',
            '.jsx',
            '.mjs',
            '.mts',
            '.cjs',
            '.cts',
            '/index.ts',
            '/index.js',
          ].map((ext) => base + ext),
        ]),
      ].filter((p) => modules.has(p) || files.has(p));
      if (paths.length > 1) warn(path, 'ambiguous-import');
      if (paths.length === 1) return paths[0];
      if (!paths.length && /\.(?:[cm]?[jt]sx?|wasm)$/.test(specifier)) warn(path, 'missing-import');
      return;
    }
    for (const stmt of file.statements) {
      if (
        ts.isImportDeclaration(stmt) &&
        ts.isStringLiteral(stmt.moduleSpecifier) &&
        stmt.importClause &&
        !stmt.importClause.isTypeOnly
      ) {
        const target = resolve(stmt.moduleSpecifier.text);
        if (!target) continue;
        const names = stmt.importClause.namedBindings;
        if (stmt.importClause.name || !names || !ts.isNamedImports(names))
          warn(path, 'unsupported-import');
        if (names && ts.isNamedImports(names))
          for (const el of names.elements) {
            if (el.isTypeOnly) continue;
            const sym = checker.getSymbolAtLocation(el.name);
            if (sym) {
              const id = key(target, (el.propertyName ?? el.name).text);
              imported.set(sym, id);
              localImports.set(el.name.text, id);
            }
          }
      }
      if (
        ts.isExportDeclaration(stmt) &&
        !stmt.isTypeOnly &&
        stmt.moduleSpecifier &&
        ts.isStringLiteral(stmt.moduleSpecifier)
      ) {
        const target = resolve(stmt.moduleSpecifier.text);
        if (!target) continue;
        if (!stmt.exportClause || !ts.isNamedExports(stmt.exportClause)) {
          warn(path, 'unsupported-export');
          continue;
        }
        for (const el of stmt.exportClause.elements)
          if (!el.isTypeOnly)
            record(
              key(target, (el.propertyName ?? el.name).text),
              el.name.text,
              at(file, el.name),
              'Re-exports named binding',
            );
      }
    }
    const forwarded = new Map<string, string[]>();
    for (const stmt of file.statements) {
      if (
        !ts.isExportDeclaration(stmt) ||
        stmt.isTypeOnly ||
        stmt.moduleSpecifier ||
        !stmt.exportClause ||
        !ts.isNamedExports(stmt.exportClause)
      )
        continue;
      for (const el of stmt.exportClause.elements) {
        if (el.isTypeOnly) continue;
        const target = localImports.get((el.propertyName ?? el.name).text);
        if (target) record(target, el.name.text, at(file, el.name), 'Re-exports named binding');
        else {
          const name = (el.propertyName ?? el.name).text;
          const names = forwarded.get(name) ?? [];
          names.push(el.name.text);
          forwarded.set(name, names);
        }
      }
    }
    // Track top-level helpers separately so two functions in a module do not
    // acquire each other's callers.
    const helpers = new Map<ts.Symbol, string>();
    for (const stmt of file.statements) {
      const list = ts.isVariableStatement(stmt)
        ? stmt.declarationList.declarations.map((d) => d.name)
        : ts.isFunctionDeclaration(stmt)
          ? [stmt.name]
          : [];
      for (const id of list)
        if (id && ts.isIdentifier(id)) {
          const sym = checker.getSymbolAtLocation(id);
          if (sym) helpers.set(sym, key(path, id.text));
        }
    }
    function visit(node: ts.Node, owner: string) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node))
        return;
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
      )
        warn(path, 'dynamic-import');
      if (
        ts.isIdentifier(node) &&
        (localImports.has(node.text) || helpers.size) &&
        !(
          'name' in node.parent &&
          node.parent.name === node &&
          !ts.isShorthandPropertyAssignment(node.parent)
        )
      ) {
        const symbol = ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node);
        const target = symbol && (imported.get(symbol) ?? helpers.get(symbol));
        if (target && target !== key(path, owner))
          record(
            target,
            owner,
            at(file, node),
            imported.has(symbol) ? 'References imported symbol' : 'Uses local helper',
          );
      }
      ts.forEachChild(node, (child) => visit(child, owner));
    }
    for (const stmt of file.statements) {
      const exposed =
        ts.canHaveModifiers(stmt) &&
        ts.getModifiers(stmt)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      function inspect(node: ts.Node, name: string) {
        const aliases = forwarded.get(name) ?? [];
        if (aliases.length > 16) throw new Error('Too many forwarded names.');
        if (exposed || !aliases.length) visit(node, name);
        for (const alias of aliases) visit(node, alias);
      }
      if (ts.isVariableStatement(stmt)) {
        for (const d of stmt.declarationList.declarations)
          inspect(d, ts.isIdentifier(d.name) ? d.name.text : '');
      } else inspect(stmt, ts.isFunctionDeclaration(stmt) && stmt.name ? stmt.name.text : '');
    }
  }
  return uses;
}

export async function webImpact(fs: SrijikaProjectFileSystem, part: ImpactPart, hashes: string[]) {
  if (!(await fs.isRegularFile(webManifest))) return;
  const snapshot = await webSnapshot(fs.root);
  hashes.push(snapshot.revision);
  const nodes = new Map<string, ImpactNode>(),
    pending: string[] = [];
  const warnings = new Map<string, ImpactNode>();
  function warn(file: string, reason: string) {
    const id = 'web-unknown/' + digest(file + '\n' + reason).slice(0, 24);
    if (warnings.size >= 1024) throw new Error('Too many incomplete web bindings.');
    warnings.set(id, { id, kind: 'uncertain', label: reason, location: sourceAt(file) });
  }
  for (const note of snapshot.unknown) warn(note.file, note.reason);
  function link(from: ImpactNode, to: string, reason: string) {
    if (!nodes.has(from.id)) {
      nodes.set(from.id, from);
      pending.push(from.id);
    }
    part.edges.push({ from: from.id, to, reason, location: from.location });
  }
  for (const entry of snapshot.rust) {
    const id = 'rust/' + entry.file + '#' + entry.name;
    if (nodes.has(id)) {
      warn(entry.file, 'ambiguous-rust-export');
      continue;
    }
    nodes.set(id, {
      id,
      label: entry.name,
      kind: 'contract',
      location: sourceAt(entry.file, entry.line),
    });
  }
  const rust = [...nodes.keys()];
  for (const entry of snapshot.evidence) {
    const id = key(entry.module.file, entry.alias);
    link(
      { id, kind: 'client', label: entry.alias, location: entry.module },
      'rust/' + entry.source.file + '#' + entry.name,
      'Binds Rust export',
    );
    link(
      {
        id: key(entry.declaration.file, entry.alias),
        kind: 'contract',
        label: entry.alias,
        location: entry.declaration,
      },
      id,
      'Declares web signature',
    );
  }
  const modules = new Set(snapshot.bindings.map((b) => b.module));
  if (modules.size) {
    const policy = snapshot.policy;
    const files = new Map<string, ts.SourceFile>();
    let total = 0;
    const paths = await fs.walkFiles([''], {
      maximumFiles: 2048,
      maximumDirectories: 4096,
      maximumEntries: 65536,
      maximumDepth: 20,
      ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
      allowIgnoredDirectorySymlinks: true,
      acceptFile: (n) => /\.[cm]?[jt]sx?$/.test(n) && !n.endsWith('.d.ts'),
    });
    for (const { relativePath: path } of paths) {
      if (modules.has(path) || /\.d\.[cm]?ts$/.test(path)) continue;
      await policy.include(path);
      if (
        !policy.allowsPath(path) ||
        path.split('/').some((p) => p.startsWith('.')) ||
        (await fs.inspectRegularFile(path)).nlink !== 1
      ) {
        warn(webManifest, 'withheld-source');
        continue;
      }
      const { size, source } = await fs.readText(path, 1024 * 1024);
      if ((total += size) > 16 * 1024 * 1024) throw new Error('Web reference scan exceeds 16 MiB.');
      hashes.push(path + ':' + digest(source));
      const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
      if (
        (file as ts.SourceFile & { parseDiagnostics: readonly unknown[] }).parseDiagnostics.length
      )
        warn(path, 'invalid-source');
      else files.set(path, file);
    }
    hashes.push(policy.revision());
    const uses = importsOf(files, modules, warn);
    for (const [target, refs] of uses)
      if (modules.has(target.slice(4, target.lastIndexOf('#'))) && !nodes.has(target))
        warn(refs[0]!.from.location.file, 'unmapped-import');
    for (const id of pending)
      for (const item of uses.get(id) ?? []) {
        if (!policy.allowsText(item.from.label)) {
          warn(webManifest, 'withheld-source');
          continue;
        }
        link(item.from, id, item.reason);
      }
  }
  if (warnings.size) {
    const id = 'web/incomplete';
    const location = sourceAt(webManifest);
    nodes.set(id, { id, kind: 'uncertain', label: 'Incomplete web bindings', location });
    for (const target of rust)
      part.edges.push({ from: id, to: target, reason: 'Review web bindings', location });
    for (const item of warnings.values()) link(item, id, item.label);
  }
  part.nodes.push(...nodes.values());
}
