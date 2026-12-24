import ts from 'typescript';
import type { ImpactLocation } from './backend/impact.js';
import { validSelection } from './backend/selection.js';
import type { WorkspaceGraph } from './workspace-graph-model.js';
import type { GraphInput, ScriptObserver } from './workspace-graph-inputs.js';

function primitive(type: ts.TypeNode | undefined) {
  if (!type) return;
  if (
    [
      ts.SyntaxKind.StringKeyword,
      ts.SyntaxKind.NumberKeyword,
      ts.SyntaxKind.BooleanKeyword,
      ts.SyntaxKind.VoidKeyword,
      ts.SyntaxKind.UndefinedKeyword,
      ts.SyntaxKind.BigIntKeyword,
    ].includes(type.kind)
  )
    return type.kind;
}

function signature(decl: ts.Declaration | undefined) {
  if (!decl) return;
  const fn = ts.isVariableDeclaration(decl) ? decl.initializer : decl;
  if (
    fn &&
    (ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))
  ) {
    if (
      fn.parameters.length > 128 ||
      fn.typeParameters ||
      fn.parameters.some((p) => p.dotDotDotToken || !ts.isIdentifier(p.name))
    )
      return;
    const parameters = fn.parameters.map((p) => ({
      type: primitive(p.type),
      optional: !!(p.questionToken || p.initializer),
    }));
    return { kind: 'function' as const, parameters, result: primitive(fn.type) };
  }
  const members =
    ts.isInterfaceDeclaration(decl) && !decl.heritageClauses && !decl.typeParameters
      ? decl.members
      : ts.isTypeAliasDeclaration(decl) && !decl.typeParameters && ts.isTypeLiteralNode(decl.type)
        ? decl.type.members
        : undefined;
  if (members && members.length <= 128) {
    const fields = new Map<string, { type: number; optional: boolean }>();
    for (const member of members) {
      if (
        !ts.isPropertySignature(member) ||
        !ts.isIdentifier(member.name) ||
        member.modifiers?.length
      )
        return;
      const type = primitive(member.type);
      if (
        member.name.text.length > 128 ||
        !type ||
        fields.has(member.name.text) ||
        !validSelection(member.name.text)
      )
        return;
      fields.set(member.name.text, { type, optional: !!member.questionToken });
    }
    return { kind: 'object' as const, fields };
  }
  if (ts.isVariableDeclaration(decl) || ts.isTypeAliasDeclaration(decl)) {
    const type = primitive(decl.type);
    if (type) return { kind: 'value' as const, type };
  }
}

type Shape = ReturnType<typeof signature>;
export function signatureChange(before: Shape, after: Shape) {
  if (!before || !after || before.kind !== after.kind) return 'unknown';
  if (before.kind === 'function' && after.kind === 'function') {
    if (before.parameters.length > after.parameters.length) return 'breaking';
    if (after.parameters.some((p, i) => !p.optional && (before.parameters[i]?.optional ?? true)))
      return 'breaking';
    if (
      !before.result ||
      !after.result ||
      [...before.parameters, ...after.parameters].some((p) => !p.type)
    )
      return 'unknown';
    if (
      before.result !== after.result ||
      before.parameters.some((p, i) => p.type !== after.parameters[i]?.type)
    )
      return 'breaking';
    if (
      before.parameters.length !== after.parameters.length ||
      before.parameters.some((p, i) => p.optional !== after.parameters[i]?.optional)
    )
      return 'additive';
  }
  if (before.kind === 'value' && after.kind === 'value' && before.type !== after.type)
    return 'breaking';
}

export function scriptIndex() {
  const sources = new Map<string, ts.SourceFile>();
  let budget = 16 * 1024 * 1024;
  const onScript: ScriptObserver = (app, file, text) => {
    budget -= Buffer.byteLength(text);
    if (budget < 0 || sources.size >= 4096)
      throw new Error('Comparison exceeds 4096 scripts or 16 MiB per workspace.');
    const name = '/' + app.id + '/' + file;
    sources.set(name, ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true));
  };
  return { sources, onScript };
}

type Sources = ReturnType<typeof scriptIndex>['sources'];
export interface PackageEntry {
  node: string;
  symbols: Map<string, Shape>;
  uncertain: boolean;
}
const filename = (id: string) => '/' + id.replace('::file/', '/');
const fileId = (file: string) => file.slice(1).replace('/', '::file/');

// The compiler sees only graph-indexed buffers and module edges. No installed
// dependencies, project plugins, configuration inheritance or disk resolution.
function symbols(graph: WorkspaceGraph, sources: Sources, entries: Map<string, string>) {
  const destinations = new Map<string, string>();
  for (const edge of graph.edges) {
    const file = entries.get(edge.to) ?? edge.to;
    if (
      !file.includes('::file/') ||
      !edge.from.includes('::file/') ||
      !sources.has(filename(file)) ||
      edge.certainty !== 'observed'
    )
      continue;
    const key = filename(edge.from) + ':' + edge.location.start;
    const old = destinations.get(key);
    destinations.set(key, old !== undefined && old !== filename(file) ? '' : filename(file));
  }
  const program = ts.createProgram(
    [...sources.keys()],
    {
      noLib: true,
      types: [],
      noEmit: true,
      allowJs: true,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.Preserve,
    },
    {
      getSourceFile: (name) => sources.get(name),
      getDefaultLibFileName: () => '',
      writeFile: () => {},
      getCurrentDirectory: () => '/',
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
      fileExists: (name) => sources.has(name),
      readFile: (name) => sources.get(name)?.text,
      resolveModuleNameLiterals(literals, from) {
        return literals.map((literal) => {
          const resolvedFileName = destinations.get(from + ':' + literal.getStart());
          return {
            resolvedModule: resolvedFileName
              ? {
                  resolvedFileName,
                  extension: resolvedFileName.slice(resolvedFileName.lastIndexOf('.')),
                }
              : undefined,
          };
        });
      },
    },
  );
  const checker = program.getTypeChecker();
  return { checker, failed: program.getSyntacticDiagnostics().length > 0, destinations };
}

export function packageSurface(graph: WorkspaceGraph, inputs: GraphInput[], sources: Sources) {
  const files = new Map(
    graph.edges
      .filter((e) => e.to.includes('::file/') && e.from.includes('::mixed/export/'))
      .map((e) => [e.from, e.to]),
  );
  const { checker, failed, destinations } = symbols(graph, sources, files);
  const unknown = new Set<string>();
  const unresolvedExports = new Set<string>();
  const locations = new Map<string, ImpactLocation>();
  const indexed = new Map(graph.nodes.map((n) => [n.id, n]));
  const imports = new Map<string, Set<string>>();
  const packages = new Map<string, PackageEntry>();
  const incomplete = new Set<string>();
  const candidates: { node: string; name: string }[] = [];
  const referenced = new Set(graph.edges.map((e) => e.to));
  for (const [file, source] of sources) {
    const id = fileId(file);
    if (!indexed.has(id)) continue;
    function visit(node: ts.Node) {
      if (
        (ts.isCallExpression(node) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(node.expression) &&
              ['require', 'eval'].includes(node.expression.text)))) ||
        (ts.isIdentifier(node) && node.text === 'Reflect') ||
        ts.isNamespaceImport(node) ||
        (ts.isElementAccessExpression(node) &&
          !ts.isStringLiteralLike(node.argumentExpression) &&
          !ts.isNumericLiteral(node.argumentExpression))
      )
        unknown.add(id);
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const names = ts.isImportDeclaration(node)
          ? node.importClause?.namedBindings
          : node.exportClause;
        if (node.moduleSpecifier) {
          const key = file + ':' + node.moduleSpecifier.getStart();
          if (ts.isExportDeclaration(node) && !destinations.get(key)) {
            unknown.add(id);
            unresolvedExports.add(indexed.get(id)!.app);
          }
          if (names && (ts.isNamedImports(names) || ts.isNamedExports(names))) {
            const used = new Set(names.elements.map((n) => (n.propertyName ?? n.name).text));
            if (ts.isImportDeclaration(node) && node.importClause?.name) used.add('default');
            imports.set(key, used);
          } else if (ts.isImportDeclaration(node) && node.importClause?.name && !names)
            imports.set(key, new Set(['default']));
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  let count = 0;
  for (const { app, pkg } of inputs) {
    if (app.kind !== 'package') continue;
    if (!pkg?.name || pkg.incomplete || !validSelection(pkg.name) || pkg.name.length > 214)
      incomplete.add(app.id);
    if (!pkg?.name || !validSelection(pkg.name) || pkg.name.length > 214) continue;
    for (const key of pkg.entries.keys()) {
      const node = app.id + '::mixed/export/' + key;
      const entry = files.get(node);
      const file = entry && sources.get(filename(entry));
      const module = file && checker.getSymbolAtLocation(file);
      const result: PackageEntry = {
        node,
        symbols: new Map(),
        uncertain: !module || failed || unresolvedExports.has(app.id),
      };
      packages.set(app.id + '::' + pkg.name + (key === '.' ? '' : key.slice(1)), result);
      if (!module) continue;
      for (const symbol of checker.getExportsOfModule(module)) {
        if (++count > 8192) throw new Error('Comparison exceeds 8192 exported symbols.');
        const name = symbol.getName();
        if (!validSelection(name) || name.length > 128) {
          result.uncertain = true;
          continue;
        }
        const target =
          symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        const decl = target.declarations?.length === 1 ? target.declarations[0] : undefined;
        if (decl) {
          const source = decl.getSourceFile();
          const origin = indexed.get(fileId(source.fileName));
          if (origin) {
            const { line, character } = source.getLineAndCharacterOfPosition(decl.getStart());
            locations.set(node + '#' + name, {
              file: origin.location.file,
              line: line + 1,
              column: character + 1,
            });
          }
        }
        result.symbols.set(name, signature(decl));
      }
    }
  }
  if (!failed && !unknown.size && !incomplete.size && !graph.requiresFullVerification) {
    const owners = new Set(inputs.filter((i) => i.app.kind === 'package').map((i) => i.app.id));
    for (const node of graph.nodes) {
      if (
        !owners.has(node.app) ||
        !node.id.includes('::file/') ||
        referenced.has(node.id) ||
        node.kind === 'test' ||
        /\/(?:index|main|cli|bin)\.[^.]+$/.test(node.location.file)
      )
        continue;
      const file = sources.get(filename(node.id));
      const module = file && checker.getSymbolAtLocation(file);
      if (!module) continue;
      for (const symbol of checker.getExportsOfModule(module)) {
        const name = symbol.getName();
        if (name.length <= 128 && validSelection(name)) candidates.push({ node: node.id, name });
        if (candidates.length > 8192) throw new Error('Too many exports to review.');
      }
    }
  }
  return { packages, unknown, incomplete, candidates, imports, failed, locations };
}
