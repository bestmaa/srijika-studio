import type { SyntaxNode } from '@lezer/common';
import type { RustItem, RustReader, RustRef } from './rust-syntax.js';

export function children(node: SyntaxNode): SyntaxNode[] {
  const nodes: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling)
    if (child.name !== 'LineComment' && child.name !== 'BlockComment') nodes.push(child);
  return nodes;
}

const names = new Set([
  'BoundIdentifier',
  'ScopeIdentifier',
  'Identifier',
  'TypeIdentifier',
  'crate',
  'super',
  'self',
  'Self',
]);

export function pathParts(node: SyntaxNode, reader: RustReader) {
  if (names.has(node.name)) return [reader.text(node)];
  return children(node)
    .filter((n) => names.has(n.name))
    .map(reader.text);
}

export function expandImport(
  node: SyntaxNode,
  scope: string[],
  visibility: RustItem['visibility'],
  reader: RustReader,
) {
  const entries = children(node).filter((n) => !['Vis', 'use', 'extern', ';'].includes(n.name));
  function add(segments: string[], branch: SyntaxNode, absolute: boolean, alias?: SyntaxNode) {
    if (!segments.length) return;
    reader.references.push({
      scope,
      kind: 'use',
      segments,
      visibility,
      location: reader.location(branch),
      ...(absolute && { absolute: true as const }),
      ...(alias && { alias: reader.text(alias) }),
    });
  }
  function expand(branch: SyntaxNode, prefix: string[], depth: number, absolute = false) {
    if (depth > 128)
      return reader.error(branch, 'backend/syntax', 'Use tree exceeds the supported depth.');
    const parts = children(branch);
    if (branch.name === 'UseList') {
      const branches = parts.filter((part) => !['{', '}', ','].includes(part.name));
      if (!branches.length && prefix.length)
        reader.references.push({
          kind: 'path',
          scope,
          segments: prefix,
          location: reader.location(branch),
          ...(absolute && { absolute: true as const }),
        });
      for (const part of branches) expand(part, prefix, depth + 1, absolute);
      return;
    }
    const path = branch.name === 'UseAsClause' ? parts[0] : branch;
    if (!path) return;
    if (path.firstChild?.name === '::') {
      if (prefix.length)
        return reader.error(
          path,
          'backend/syntax',
          'An absolute import cannot follow another prefix.',
        );
      absolute = true;
    }
    const segments = [...prefix, ...pathParts(path, reader)];
    if (branch.name === 'ScopedUseList') {
      const list = branch.getChild('UseList');
      if (list) expand(list, segments, depth + 1, absolute);
      return;
    }
    if (branch.name === 'UseWildcard') segments.push('*');
    if (segments.length > 1 && segments.at(-1) === 'self') segments.pop();
    add(segments, branch, absolute, branch.name === 'UseAsClause' ? parts.at(-1) : undefined);
  }
  if (node.name === 'ExternCrateDeclaration') {
    const name = entries[1];
    if (name)
      add(
        [name.name === 'self' ? 'crate' : reader.text(name)],
        name,
        name.name !== 'self',
        entries[3],
      );
  } else if (entries[0]) expand(entries[0], [], 0);
}

const standard = new Set([
  'assert',
  'assert_eq',
  'assert_ne',
  'cfg',
  'column',
  'compile_error',
  'concat',
  'dbg',
  'debug_assert',
  'debug_assert_eq',
  'debug_assert_ne',
  'env',
  'eprint',
  'eprintln',
  'file',
  'format',
  'format_args',
  'include_bytes',
  'include_str',
  'line',
  'matches',
  'module_path',
  'option_env',
  'panic',
  'print',
  'println',
  'stringify',
  'todo',
  'unimplemented',
  'unreachable',
  'vec',
  'write',
  'writeln',
]);

export function standardMacro(path: string[]) {
  return (
    (path.length === 1 || (path.length === 2 && ['std', 'core', 'alloc'].includes(path[0]!))) &&
    standard.has(path.at(-1)!)
  );
}

// Lezer represents macro arguments as token trees. Read only visible paths and invocations.
export function macroReferences(
  node: SyntaxNode,
  scope: string[],
  reader: RustReader,
  shadows: ReadonlySet<string>,
) {
  function builtin(segments: string[]) {
    if (!standardMacro(segments)) return false;
    if (segments.length === 1 && shadows.size) {
      for (let i = scope.length; i >= 0; i--)
        if (shadows.has([...scope.slice(0, i), segments[0]!].join('::'))) return false;
    }
    return true;
  }
  const [head, , body] = children(node);
  if (!head) return;
  function record(path: SyntaxNode, segments: string[], kind: RustRef['kind'], end: SyntaxNode) {
    if (kind === 'macro' && builtin(segments)) return;
    reader.references.push({
      scope,
      segments,
      kind,
      location: { ...reader.location(path), end: end.to },
      ...((path.name === '::' || path.firstChild?.name === '::') && { absolute: true as const }),
    });
  }
  function tokens(group: SyntaxNode, depth: number) {
    if (depth > 128)
      return reader.error(group, 'backend/syntax', 'Macro token tree exceeds the supported depth.');
    const parts = children(group);
    for (let i = 0; i < parts.length; i++) {
      const first = parts[i]!;
      if (first.name.endsWith('Tokens')) tokens(first, depth + 1);
      if (first.name !== 'Identifier') continue;
      const start = parts[i - 1]?.name === '::' ? parts[i - 1]! : first;
      const segments = [reader.text(first)];
      while (parts[i + 1]?.name === '::' && parts[i + 2]?.name === 'Identifier') {
        i += 2;
        segments.push(reader.text(parts[i]!));
      }
      const bang = parts[i + 1]?.name === '!' && parts[i + 2]?.name.endsWith('Tokens');
      if (bang || segments.length > 1) record(start, segments, bang ? 'macro' : 'path', parts[i]!);
    }
  }
  const path = pathParts(head, reader);
  if (path.length) record(head, path, 'macro', head);
  if (body && (path.at(-1) !== 'stringify' || !builtin(path))) tokens(body, 0);
}
