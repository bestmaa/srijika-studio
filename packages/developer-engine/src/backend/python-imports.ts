import type { SyntaxNode } from '@lezer/common';
import type { SourceLocation } from './model.js';

export interface PythonImport {
  specifier: string | null;
  location: SourceLocation;
  typeOnly: boolean;
  binding?: string;
  member?: string;
  memberLocation?: SourceLocation;
}
export interface PythonText {
  locate(node: Pick<SyntaxNode, 'from' | 'to'>): SourceLocation;
  text(node: SyntaxNode): string;
}

export function children(node: SyntaxNode) {
  const items: SyntaxNode[] = [];
  for (let n = node.firstChild; n; n = n.nextSibling) if (n.name !== 'Comment') items.push(n);
  return items;
}

export function plainString(text: string) {
  return /^(["'])([^"'\\\r\n]*)\1$/u.exec(text)?.[2];
}

function moduleName(name: string) {
  return /^(?:\.*[\p{ID_Start}_][\p{ID_Continue}_]*)(?:\.[\p{ID_Start}_][\p{ID_Continue}_]*)*$/u.test(
    name,
  );
}

export function pythonImports(input: PythonText) {
  const refs: PythonImport[] = [];
  const loaders = new Map([
    ['__import__', 'builtin'],
    ['importlib.import_module', 'module'],
    ['builtins.__import__', 'builtin'],
    ['runpy.run_module', 'module'],
    ['runpy.run_path', 'path'],
    ['importlib.util.spec_from_file_location', 'path'],
    ['importlib.machinery.SourceFileLoader', 'path'],
  ]);
  const guards = new Set<string>();
  const name = (node: SyntaxNode) => input.text(node).normalize('NFKC');
  const join = (nodes: SyntaxNode[]) => nodes.map(name).join('');
  const span = (nodes: SyntaxNode[]) =>
    input.locate({ from: nodes[0]!.from, to: nodes.at(-1)!.to });

  function typeOnly(node: SyntaxNode) {
    for (let p = node.parent; p; p = p.parent) {
      const guard = p.prevSibling;
      if (p.name === 'Body' && p.parent?.name === 'IfStatement' && guard && guards.has(name(guard)))
        return true;
    }
    return false;
  }

  function alias(local: string, qualified: string) {
    const key = loaders.get(qualified);
    if (key) loaders.set(local, key);
    if (qualified === 'importlib') {
      loaders.set(local + '.import_module', 'module');
      loaders.set(local + '.util.spec_from_file_location', 'path');
      loaders.set(local + '.machinery.SourceFileLoader', 'path');
    }
    if (qualified === 'importlib.util') loaders.set(local + '.spec_from_file_location', 'path');
    if (qualified === 'importlib.machinery') loaders.set(local + '.SourceFileLoader', 'path');
    if (qualified === 'runpy') {
      loaders.set(local + '.run_module', 'module');
      loaders.set(local + '.run_path', 'path');
    }
    if (qualified === 'builtins') loaders.set(local + '.__import__', 'builtin');
    if (qualified === 'importlib.*') loaders.set('import_module', 'module');
    if (qualified === 'typing' || qualified === 'typing_extensions')
      guards.add(local + '.TYPE_CHECKING');
    if (qualified === 'typing.TYPE_CHECKING' || qualified === 'typing_extensions.TYPE_CHECKING')
      guards.add(local);
  }

  function statement(node: SyntaxNode) {
    const tokens = children(node).filter((t) => t.name !== '(' && t.name !== ')');
    const mark = tokens.findIndex((t) => t.name === 'import');
    const base = tokens.slice(1, mark);
    const from = base.length > 0;
    const prefix = join(base);
    if (prefix.length > 1024) throw new Error('Python import prefix exceeds 1024 characters.');
    const type = typeOnly(node);
    const declared: string[] = [];
    for (let i = mark + 1; i < tokens.length;) {
      const start = i;
      while (i < tokens.length && tokens[i]!.name !== ',' && tokens[i]!.name !== 'as') i++;
      const parts = tokens.slice(start, i);
      const local = tokens[i]?.name === 'as' ? tokens[++i] : undefined;
      i++;
      if (!parts.length) continue;
      const member = join(parts);
      const binding = local ? name(local) : from ? member : member.split('.')[0]!;
      alias(binding, from ? prefix + '.' + member : local ? member : binding);
      if (binding !== '*') declared.push(binding);
      refs.push({
        specifier: from ? prefix : member,
        location: span(from ? base : parts),
        binding: from || local ? binding : member,
        typeOnly: type,
        ...(from ? { member, memberLocation: span(parts) } : {}),
      });
    }
    return declared;
  }

  function loader(node: SyntaxNode) {
    if (node.name === 'VariableName') return name(node);
    if (node.name === 'MemberExpression' && node.to - node.from <= 1024)
      return name(node).replaceAll(/\s/gu, '');
    if (
      node.name === 'ParenthesizedExpression' &&
      node.firstChild?.nextSibling?.name === 'VariableName'
    )
      return name(node.firstChild.nextSibling);
    return '';
  }

  function assignment(node: SyntaxNode) {
    if (node.firstChild?.name === 'VariableName' && node.lastChild)
      alias(name(node.firstChild), loader(node.lastChild));
  }

  function dynamic(node: SyntaxNode) {
    const callee = node.firstChild,
      list = node.getChild('ArgList');
    if (!callee || !list) return;
    const mode = loaders.get(loader(callee));
    if (!mode) return;
    const args = children(list).slice(1, -1);
    if (args.at(-1)?.name === ',') args.pop();
    const first = args[0];
    const specifier = first?.name === 'String' ? plainString(input.text(first)) : undefined;
    const relative = specifier?.startsWith('.');
    // A different package argument or __import__ level changes the resolution base.
    const current =
      mode === 'module' &&
      args[1]?.name === ',' &&
      (args.length === 3 ||
        (args.length === 5 && name(args[2]!) === 'package' && args[3]?.name === 'AssignOp')) &&
      name(args.at(-1)!) === '__package__';
    const literal =
      mode !== 'path' &&
      specifier &&
      moduleName(specifier) &&
      (relative ? current : args.length === 1);
    refs.push({
      specifier: literal ? specifier : null,
      location: input.locate(callee),
      typeOnly: typeOnly(node),
    });
  }
  return { refs, statement, assignment, dynamic };
}
