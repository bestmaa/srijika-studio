import type { SyntaxNode } from '@lezer/common';
import type { BackendSource } from './analyzer.js';
import type { SourceLocation } from './model.js';
import { children, plainString } from './python-imports.js';
import { parsePython } from './python-syntax.js';

type Definition = {
  name: string;
  location: SourceLocation;
  test: boolean;
  parameters: string[];
};
type Argument = { literal?: string; symbol?: string; at: SourceLocation };
type Call = { owner: string; callee: string; at: SourceLocation; args: Argument[] };
type Access = { owner: string; receiver: string; key: Argument };

function ancestors(node: SyntaxNode, text: (node: SyntaxNode) => string) {
  const scope: string[] = [];
  let depth = 0;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (++depth > 64) return;
    if (parent.name !== 'FunctionDefinition' && parent.name !== 'ClassDefinition') continue;
    const name = parent.getChild('VariableName');
    if (!name || name.to - name.from > 256) return;
    scope.unshift(text(name).normalize('NFKC'));
  }
  return scope.join('.');
}

export function pythonFacts(input: BackendSource, charge: () => void) {
  const definitions: Definition[] = [];
  const calls: Call[] = [];
  const accesses: Access[] = [];
  const syntax = parsePython(input, (node, span) => {
    const text = (item: SyntaxNode) => span.text(item);
    const locate = (item: SyntaxNode) => span.locate(item);
    const declaration = node.name === 'FunctionDefinition' || node.name === 'ClassDefinition';
    if (!declaration && node.name !== 'CallExpression' && node.name !== 'MemberExpression') return;
    const scope = ancestors(node, text);
    if (scope === undefined) return;
    if (declaration) {
      const token = node.getChild('VariableName');
      if (!token || token.to - token.from > 256) return;
      charge();
      const local = text(token).normalize('NFKC');
      const args = node.getChild('ParamList')?.getChildren('VariableName') ?? [];
      definitions.push({
        name: scope ? scope + '.' + local : local,
        location: locate(token),
        test: node.name === 'FunctionDefinition' && /^(?:test_|test[A-Z])/u.test(local),
        parameters: args.slice(0, 2).map((n) => text(n).normalize('NFKC')),
      });
      return;
    }
    const base = node.firstChild;
    if (!base || base.to - base.from > 256) return;
    const callee = text(base).replaceAll(/\s/gu, '').normalize('NFKC');
    if (!/^[\p{ID_Start}_][\p{ID_Continue}_.]*$/u.test(callee)) return;
    const arg = (item: SyntaxNode): Argument => {
      const at = locate(item);
      if (item.to - item.from > 256) return { at };
      if (item.name === 'VariableName') return { at, symbol: text(item).normalize('NFKC') };
      const literal = item.name === 'String' ? plainString(text(item)) : undefined;
      return literal === undefined ? { at } : { at, literal };
    };
    if (node.name === 'MemberExpression') {
      const sub = node.getChild('Subscript');
      if (!sub) return;
      const items = children(sub);
      if (items.length === 3) {
        charge();
        accesses.push({ owner: scope, receiver: callee, key: arg(items[1]!) });
      }
      return;
    }
    const list = node.getChild('ArgList');
    if (!list) return;
    charge();
    const args = children(list)
      .slice(1, -1)
      .filter((n) => n.name !== ',')
      .slice(0, 3)
      .map(arg);
    if (callee.endsWith('.get') && args[0])
      accesses.push({ owner: scope, receiver: callee.slice(0, -4), key: args[0] });
    calls.push({ owner: scope, callee, args, at: locate(base) });
  });
  return { syntax, definitions, calls, accesses };
}

export type PythonFacts = ReturnType<typeof pythonFacts>;
