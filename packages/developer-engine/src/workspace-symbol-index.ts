import ts from 'typescript';
import { compareText } from './backend/impact.js';
import type { Script, SymbolProgram } from './workspace-symbol-program.js';

export interface SymbolItem {
  role: 'definition' | 'type' | 'caller' | 'test' | 'reexport' | 'reference';
  fileId: string;
  selector?: string;
  certainty: 'resolved' | 'inferred';
  location: { file: string; start: number; end: number; line: number; column: number };
  truncated?: boolean;
  excerpt?: string;
  withheld?: 'policy' | 'budget';
}

interface Named {
  node: ts.Node;
  name: ts.Identifier;
  selector: string;
  key: ts.Declaration | undefined;
  file: Script;
}
interface Use {
  token: ts.Identifier;
  file: Script;
  owner?: Named;
  call: boolean;
}

function declarations(
  source: ts.SourceFile,
  add: (node: ts.Node, name: ts.Identifier, key: string) => void,
) {
  for (const stmt of source.statements) {
    if (
      ts.isFunctionDeclaration(stmt) ||
      ts.isTypeAliasDeclaration(stmt) ||
      ts.isEnumDeclaration(stmt) ||
      ts.isInterfaceDeclaration(stmt) ||
      ts.isClassDeclaration(stmt)
    ) {
      if (!stmt.name) continue;
      add(stmt, stmt.name, stmt.name.text);
      if (ts.isClassDeclaration(stmt) || ts.isInterfaceDeclaration(stmt))
        for (const member of stmt.members) {
          if (
            !(ts.isMethodDeclaration(member) || ts.isMethodSignature(member)) ||
            !ts.isIdentifier(member.name)
          )
            continue;
          const modifiers = ts.getModifiers(member);
          if (modifiers?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword)) continue;
          const prefix = modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
            ? '.static.'
            : '.';
          add(member, member.name, stmt.name.text + prefix + member.name.text);
        }
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations)
        if (
          ts.isIdentifier(d.name) &&
          d.initializer &&
          (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
        )
          add(d, d.name, d.name.text);
    } else if (
      ts.isExportDeclaration(stmt) &&
      stmt.exportClause &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const spec of stmt.exportClause.elements)
        if (ts.isIdentifier(spec.name)) add(spec, spec.name, spec.name.text);
    }
  }
}

// Compare the resolved declarations, including imported aliases and
// instantiated generic methods, rather than their displayed names.
function canonical(
  checker: ts.TypeChecker,
  token: ts.Identifier,
  warnings: Set<string>,
  depth = 0,
): ts.Declaration | undefined {
  let symbol = ts.isShorthandPropertyAssignment(token.parent)
    ? checker.getShorthandAssignmentValueSymbol(token.parent)
    : checker.getSymbolAtLocation(token);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declarations = symbol?.declarations;
  const first = declarations?.[0];
  if (!first) return;
  // A union receiver can contribute a different method from each owner.
  // Overload signatures on one owner still describe a single declaration.
  if (declarations?.some((d) => d.parent !== first.parent)) {
    warnings.add('ambiguous-reference');
    return;
  }
  if (
    ts.isVariableDeclaration(first) &&
    ts.isVariableDeclarationList(first.parent) &&
    first.parent.flags & ts.NodeFlags.Const &&
    first.initializer
  ) {
    const init = first.initializer;
    const alias = ts.isPropertyAccessExpression(init) ? init.name : init;
    if (ts.isIdentifier(alias)) {
      if (depth >= 8) {
        warnings.add('alias-limit');
        return;
      }
      return canonical(checker, alias, warnings, depth + 1);
    }
  }
  return first;
}

function callFor(token: ts.Identifier) {
  const expr =
    ts.isPropertyAccessExpression(token.parent) && token.parent.name === token
      ? token.parent
      : token;
  const parent = expr.parent;
  if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === expr)
    return parent;
}

function span(
  file: Script,
  role: SymbolItem['role'],
  node: ts.Node,
  anchor: ts.Identifier,
  owner?: Named,
): SymbolItem {
  const tree = anchor.getSourceFile();
  const initial = node.getStart(tree);
  let start = Math.max(initial, anchor.getStart(tree) - 128);
  const splitsPair = (position: number) =>
    tree.text.charCodeAt(position) >= 0xdc00 && tree.text.charCodeAt(position) <= 0xdfff;
  if (splitsPair(start)) start++;
  let end = Math.min(node.end, start + 384);
  if (splitsPair(end)) end--;
  const pos = tree.getLineAndCharacterOfPosition(start);
  return {
    role,
    fileId: file.node.id,
    ...(owner && { selector: owner.selector }),
    certainty: /\.[cm]?jsx?$/.test(tree.fileName) ? 'inferred' : 'resolved',
    location: {
      file: file.node.location.file,
      start,
      end,
      line: pos.line + 1,
      column: pos.character + 1,
    },
    ...((start !== initial || end !== node.end) && { truncated: true }),
  };
}

function ranked(items: SymbolItem[]) {
  const priority: SymbolItem['role'][] = [
    'definition',
    'type',
    'caller',
    'test',
    'reexport',
    'reference',
  ];
  items.sort(
    (a, b) =>
      priority.indexOf(a.role) - priority.indexOf(b.role) ||
      compareText(a.fileId, b.fileId) ||
      a.location.start - b.location.start,
  );
  const first: SymbolItem[] = [],
    rest: SymbolItem[] = [];
  const seen = new Set<SymbolItem['role']>();
  const ranges = new Map<string, SymbolItem['location'][]>();
  for (const item of items) {
    const { fileId, location, role } = item;
    const earlier = ranges.get(fileId) ?? [];
    if (earlier.some((other) => other.start < location.end && location.start < other.end)) continue;
    earlier.push(location);
    ranges.set(fileId, earlier);
    (seen.has(role) ? rest : first).push(item);
    seen.add(role);
  }
  return [...first, ...rest];
}

export function symbolItems(snapshot: SymbolProgram, selector: string): SymbolItem[] {
  const { program, files, warnings, graph } = snapshot;
  const [id, member, ...extra] = selector.split('#');
  if (
    !id ||
    extra.length ||
    member === '' ||
    !graph.nodes.some((n) => n.id === id && id.startsWith(n.app + '::file/'))
  )
    throw new Error('Choose a qualified workspace file ID and optional declaration name.');
  if (![...files.values()].some((f) => f.node.id === id)) {
    warnings.add('file-only');
    return [];
  }
  const checker = program.getTypeChecker();
  const selected: Named[] = [],
    all: Named[] = [];
  const named = new Map<ts.Node, Named>();
  for (const source of program.getSourceFiles()) {
    const file = files.get(source.fileName);
    if (!file) continue;
    declarations(source, (node, name, key) => {
      if (all.length >= 8192) throw new Error('Too many declarations. Use file context.');
      const declaration = {
        node,
        name,
        selector: file.node.id + '#' + key,
        key: canonical(checker, name, warnings),
        file,
      };
      all.push(declaration);
      named.set(node, declaration);
      if (file.node.id === id && (!member || key === member)) selected.push(declaration);
    });
  }
  const definition = (d: Named, listing = false) =>
    span(
      d.file,
      ts.isExportSpecifier(d.node) ? 'reexport' : 'definition',
      listing ? d.name : d.node,
      d.name,
      d,
    );
  if (!member) return ranked(selected.map((d) => definition(d, true)));
  if (!selected.length) throw new Error('Unknown declaration. List the symbols for this file.');
  const key = selected[0]!.key;
  if (!key || selected.some((d) => d.key !== key)) {
    warnings.add('unresolved-declaration');
    return ranked(selected.map((d) => definition(d)));
  }
  const related = all.filter((d) => d.key === key);
  const items = related.map((d) => definition(d));
  const types = new Set<ts.Declaration>();
  const uses = new Map<ts.Declaration, Use[]>();
  let budget = 200000;
  function scan(node: ts.Node, file: Script, owner?: Named) {
    if (--budget < 0)
      throw new Error('Symbol lookup exceeds 200000 syntax nodes. Use file context.');
    const current = named.get(node) ?? owner;
    if (ts.isElementAccessExpression(node)) warnings.add('computed-access');
    if (
      ts.isIdentifier(node) &&
      node !== current?.name &&
      !ts.isExportSpecifier(node.parent) &&
      !(ts.isImportSpecifier(node.parent) && node.parent.propertyName === node)
    ) {
      const target = canonical(checker, node, warnings);
      if (target) {
        if (current?.key === key && ts.isPartOfTypeNode(node) && target !== key) types.add(target);
        const references = uses.get(target) ?? [];
        references.push({
          token: node,
          file,
          call: !!callFor(node),
          ...(current && { owner: current }),
        });
        uses.set(target, references);
      } else if (ts.isPropertyAccessExpression(node.parent) && node.text === keyName)
        warnings.add('unresolved-member');
    }
    ts.forEachChild(node, (child) => scan(child, file, current));
  }
  const keyName = selected[0]!.name.text;
  for (const source of program.getSourceFiles()) {
    const file = files.get(source.fileName);
    if (file) scan(source, file);
  }
  for (const d of all)
    if (d.key && types.has(d.key) && !ts.isExportSpecifier(d.node))
      items.push(span(d.file, 'type', d.node, d.name, d));

  const callers = new Set<ts.Declaration>();
  for (const use of uses.get(key) ?? []) {
    const { file, token, call, owner } = use;
    const role = file.node.kind === 'test' ? 'test' : call ? 'caller' : 'reference';
    const match = ts.isImportSpecifier(token.parent) ? token.parent : (callFor(token) ?? token);
    items.push(span(file, role, match, token, owner));
    if (call && owner?.key && owner.key !== key) callers.add(owner.key);
  }
  for (const caller of callers)
    for (const { token, file, owner, call } of uses.get(caller) ?? [])
      if (call && file.node.kind === 'test')
        items.push(span(file, 'test', callFor(token) ?? token, token, owner));
  if (items.length > 4096) throw new Error('Too many symbol matches. Use file context.');
  return ranked(items);
}
