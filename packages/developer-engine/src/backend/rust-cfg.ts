import type { SyntaxNode } from '@lezer/common';
import type { RustReader, RustRef } from './rust-syntax.js';
import { children, pathParts } from './rust-use.js';

const builtins = new Set([
  'allow',
  'automatically_derived',
  'bench',
  'cfg',
  'cold',
  'crate_name',
  'crate_type',
  'deny',
  'deprecated',
  'doc',
  'expect',
  'export_name',
  'feature',
  'forbid',
  'global_allocator',
  'ignore',
  'inline',
  'link',
  'link_name',
  'link_section',
  'macro_export',
  'macro_use',
  'must_use',
  'no_main',
  'no_mangle',
  'no_std',
  'non_exhaustive',
  'panic_handler',
  'repr',
  'rustfmt',
  'should_panic',
  'target_feature',
  'test',
  'track_caller',
  'unsafe',
  'used',
  'warn',
]);
const derives = new Set([
  'Clone',
  'Copy',
  'Debug',
  'Default',
  'Eq',
  'Hash',
  'Ord',
  'PartialEq',
  'PartialOrd',
]);

function groups(body: SyntaxNode): SyntaxNode[][] {
  if (body.name !== 'ParenthesizedTokens') throw new Error();
  const args: SyntaxNode[][] = [];
  let current: SyntaxNode[] = [];
  for (const part of children(body).slice(1, -1)) {
    if (part.name !== ',') current.push(part);
    else {
      if (!current.length) throw new Error();
      args.push(current);
      current = [];
    }
  }
  if (current.length) args.push(current);
  return args;
}

function literal(node: SyntaxNode, reader: RustReader) {
  const value = reader.text(node);
  if (node.name === 'RawString' && value.startsWith('r'))
    return value.slice(value.indexOf('"') + 1, value.lastIndexOf('"'));
  if (node.name !== 'String' || !value.startsWith('"')) throw new Error();
  return JSON.parse(value) as string;
}

function predicate(parts: SyntaxNode[], reader: RustReader, depth: number): boolean {
  const [key, operator, value] = parts;
  if (depth > 64 || key?.name !== 'Identifier') throw new Error();
  const name = reader.text(key);
  if (!operator) return name === 'true' || (name !== 'false' && reader.cfg.has(name));
  if (operator.name === '=' && value && parts.length === 3)
    return reader.cfg.has(name + '=' + literal(value, reader));
  if (parts.length !== 2) throw new Error();
  const conditions = groups(operator).map((group) => predicate(group, reader, depth + 1));
  if (name === 'all') return conditions.every(Boolean);
  if (name === 'any') return conditions.some(Boolean);
  if (name === 'not' && conditions.length === 1) return !conditions[0];
  throw new Error();
}

export function rustAttributes(nodes: SyntaxNode[], scope: string[], reader: RustReader) {
  let test = false;
  let active = true,
    path: string | undefined;
  const macros: RustRef[] = [];
  function apply(parts: SyntaxNode[], node: SyntaxNode, depth: number) {
    const [key, op, value] = parts;
    if (!key || depth > 64) throw new Error();
    const segments =
      key.name === 'ScopedIdentifier'
        ? pathParts(key, reader)
        : parts.filter((part) => part.name === 'Identifier').map(reader.text);
    const name = segments.join('::');
    const macro = (
      target: string[],
      absolute = key.firstChild?.name === '::' || key.name === '::',
    ) =>
      macros.push({
        scope,
        kind: 'macro',
        segments: target,
        location: reader.location(node),
        ...(absolute && { absolute: true as const }),
      });
    if (['test', 'tokio::test', 'async_std::test'].includes(name)) test = true;
    if (name === 'cfg' || name === 'cfg_attr') {
      if (parts.length !== 2 || !op) throw new Error();
      const [condition, ...rest] = groups(op);
      if (!condition || (name === 'cfg' && rest.length)) throw new Error();
      const enabled = predicate(condition, reader, depth + 1);
      if (name === 'cfg') active = active && enabled;
      else if (enabled) for (const other of rest) apply(other, node, depth + 1);
    } else if (name === 'path') {
      if (path !== undefined || op?.name !== '=' || !value || parts.length !== 3) throw new Error();
      path = literal(value, reader);
      if (!path || path.includes('\0')) throw new Error();
    } else if (name === 'derive' && op) {
      for (const arg of groups(op)) {
        const target = arg.filter((part) => part.name === 'Identifier').map(reader.text);
        if (target.length && !derives.has(target.join('::'))) macro(target, arg[0]?.name === '::');
      }
    } else if (name === 'test' || name === 'bench') {
      active = active && reader.cfg.has('test');
    } else if (
      name &&
      !builtins.has(name) &&
      !['clippy', 'rustfmt', 'diagnostic'].includes(segments[0]!)
    )
      macro(segments);
  }
  for (const node of nodes) {
    const meta = node.getChild('MetaItem');
    try {
      if (meta) apply(children(meta), node, 0);
    } catch {
      reader.error(
        node,
        'backend/rust-cfg',
        'Unsupported Rust attribute. Use literal paths and cfg flags, all, any or not.',
      );
    }
  }
  return { active, path, macros, test };
}
