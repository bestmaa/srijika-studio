import type { SyntaxNode } from '@lezer/common';
import { parser } from '@lezer/python';
import type { BackendSource } from './analyzer.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';
import { children, plainString, pythonImports, type PythonText } from './python-imports.js';

function positions({ path: file, source }: BackendSource) {
  const starts = [0];
  for (const m of source.matchAll(/\r\n?|\n/gu)) starts.push(m.index + m[0].length);
  const ends = starts.slice(1).concat(source.length);
  function locate({ from: start, to: end }: Pick<SyntaxNode, 'from' | 'to'>): SourceLocation {
    let left = 0,
      right = starts.length;
    while (right - left > 1) {
      const middle = (right + left) >>> 1;
      if (starts[middle]! <= start) left = middle;
      else right = middle;
    }
    return { file, line: left + 1, column: start - starts[left]! + 1, start, end };
  }
  function lines() {
    const result: SourceLocation[] = [];
    for (const [i, start] of starts.entries()) {
      const end = ends[i]!;
      const offset = source.slice(start, end).search(/\S/u);
      if (offset >= 0)
        result.push({ file, line: i + 1, column: offset + 1, start: start + offset, end });
    }
    return result;
  }
  const text = (node: SyntaxNode) => source.slice(node.from, node.to);
  function comment(node: SyntaxNode) {
    ends[locate(node).line - 1] = node.from;
  }
  return { locate, lines, text, comment };
}

function publicNames(node: SyntaxNode, text: (n: SyntaxNode) => string) {
  if (node.name !== 'ArrayExpression' && node.name !== 'TupleExpression') return;
  const names = new Set<string>();
  for (const item of children(node).slice(1, -1)) {
    if (item.name === ',') continue;
    const value = item.name === 'String' ? plainString(text(item)) : undefined;
    if (!value || !/^[\p{ID_Start}_][\p{ID_Continue}_]*$/u.test(value)) return;
    names.add(value);
  }
  return names;
}

// The grammar inserts a missing expression for an empty yield. Limit the
// exception to that exact recovery point inside a generator's body.
function bareYield(error: SyntaxNode): boolean {
  const statement = error.parent;
  if (
    error.from !== error.to ||
    (statement?.name !== 'YieldStatement' && statement?.name !== 'YieldExpression')
  )
    return false;
  let previous = error.prevSibling;
  while (previous?.name === 'Comment') previous = previous.prevSibling;
  if (previous?.name !== 'yield' || previous.prevSibling) return false;
  for (let node: SyntaxNode | null = statement; node; node = node.parent) {
    if (node.parent?.name === 'FunctionDefinition') return node.name === 'Body';
    if (node.parent?.name === 'ClassDefinition') return false;
  }
  return false;
}

export function parsePython(
  source: BackendSource,
  observe?: (node: SyntaxNode, span: PythonText) => void,
) {
  const tree = parser.parse(source.source);
  const span = positions(source);
  const imports = pythonImports(span);
  const declarations = new Set<string>();
  const diagnostics: BackendDiagnostic[] = [];
  const members = new Map<string, Map<string, SourceLocation>>();
  const calls: SyntaxNode[] = [];
  const assignments: SyntaxNode[] = [];
  let exports: Set<string> | undefined;
  let nested = 0;
  const boundary = (name: string) => name === 'FunctionDefinition' || name === 'ClassDefinition';
  const declare = (node: SyntaxNode) => declarations.add(span.text(node).normalize('NFKC'));
  function invalidExports(node: SyntaxNode) {
    diagnostics.push({
      ...span.locate(node),
      code: 'backend/unsupported',
      message: 'Use one literal list or tuple for Python __all__.',
    });
  }

  tree.iterate({
    enter(cursor) {
      if (cursor.type.isError) {
        if (bareYield(cursor.node)) return false;
        if (!diagnostics.length)
          diagnostics.push({
            ...span.locate(cursor),
            code: 'backend/syntax',
            message: 'Unable to parse Python source.',
          });
        return false;
      }
      const { name, node } = cursor;
      observe?.(node, span);
      if (name === 'Comment') span.comment(node);
      if (name === 'CallExpression') calls.push(node);
      if (
        name === 'MemberExpression' &&
        node.firstChild &&
        node.lastChild?.name === 'PropertyName' &&
        node.to - node.from <= 1024
      ) {
        const base = span.text(node.firstChild).replaceAll(/\s/gu, '').normalize('NFKC');
        if (/^[\p{ID_Start}_][\p{ID_Continue}_.]*$/u.test(base)) {
          const visible = members.get(base) ?? new Map<string, SourceLocation>();
          const attr = span.text(node.lastChild).normalize('NFKC');
          if (!visible.has(attr)) visible.set(attr, span.locate(node.lastChild));
          members.set(base, visible);
        }
      }
      if (name === 'ImportStatement') {
        const names = imports.statement(node);
        if (!nested) for (const local of names) declarations.add(local);
      }
      if (name === 'AssignStatement') {
        assignments.push(node);
        if (!nested) {
          for (
            let part = node.firstChild;
            part && part.name !== 'AssignOp';
            part = part.nextSibling
          ) {
            if (part.name !== 'VariableName') continue;
            declare(part);
            if (span.text(part) === '__all__') {
              const values = node.lastChild && publicNames(node.lastChild, span.text);
              if (!values || exports) invalidExports(node);
              else exports = values;
            }
          }
        }
      }
      if (
        !nested &&
        (name === 'UpdateStatement' || name === 'MemberExpression') &&
        node.firstChild?.name === 'VariableName' &&
        span.text(node.firstChild) === '__all__'
      )
        invalidExports(node);
      if (boundary(name)) {
        const local = node.getChild('VariableName');
        if (!nested && local) declare(local);
        nested++;
      }
    },
    leave(node) {
      if (boundary(node.name)) nested--;
    },
  });
  for (const node of assignments) imports.assignment(node);
  for (const node of calls) imports.dynamic(node);
  const visible = exports ?? new Set([...declarations].filter((name) => !name.startsWith('_')));
  return {
    location: span.locate(tree.topNode),
    meaningfulLines: span.lines(),
    diagnostics,
    declarations,
    members,
    exports: visible,
    explicit: !!exports,
    refs: imports.refs,
  };
}
export type PythonSyntax = ReturnType<typeof parsePython>;
