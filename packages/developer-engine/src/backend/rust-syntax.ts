import type { SyntaxNode } from '@lezer/common';
import { parser } from '@lezer/rust';
import type { BackendSource } from './analyzer.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';
import { rustAttributes } from './rust-cfg.js';
import { children, expandImport, macroReferences, pathParts, standardMacro } from './rust-use.js';

export interface RustItem {
  scope: string[];
  name: string;
  kind: 'module' | 'inline' | 'item';
  visibility: 'public' | 'crate' | 'private' | 'super';
  location: SourceLocation;
  path?: string;
  inactive?: true;
  shadowsBuiltin?: true;
  test?: true;
}
export interface RustRef {
  scope: string[];
  segments: string[];
  kind: 'use' | 'path' | 'macro';
  location: SourceLocation;
  alias?: string;
  absolute?: true;
  visibility?: RustItem['visibility'];
}
export interface RustSyntax {
  location: SourceLocation;
  meaningfulLines: SourceLocation[];
  diagnostics: BackendDiagnostic[];
  items: RustItem[];
  references: RustRef[];
}
export interface RustReader {
  cfg: ReadonlySet<string>;
  references: RustRef[];
  text(this: void, node: SyntaxNode): string;
  location(node: SyntaxNode): SourceLocation;
  error(node: SyntaxNode, code: string, message: string): void;
}

const typeItems = new Set(['StructItem', 'EnumItem', 'TraitItem', 'TypeItem', 'UnionItem']);
const namedItems = new Set([
  ...typeItems,
  'FunctionItem',
  'StaticItem',
  'ConstItem',
  'MacroDefinition',
  'DeclarativeMacroItem',
]);

function visibility(node: SyntaxNode, reader: RustReader): RustItem['visibility'] {
  const vis = node.getChild('Vis');
  if (!vis) return 'private';
  const restriction = children(vis).filter((n) => !['pub', '(', 'in', ')'].includes(n.name));
  if (!restriction.length) return 'public';
  const name = restriction[0]!.name;
  if (name === 'crate' || name === 'super') return name;
  if (name !== 'self')
    reader.error(
      vis,
      'backend/rust-visibility',
      'Use pub, pub(crate), pub(super) or module-private visibility.',
    );
  return 'private';
}

function positions({ source, path: file }: BackendSource) {
  const starts = [0];
  for (const part of source.matchAll(/\r\n?|\n/gu)) starts.push(part.index + part[0].length);
  const hidden = new Uint8Array(source.length);
  const hide = (start: number, end: number) => hidden.fill(1, start, end);
  function location({ from: start, to: end }: Pick<SyntaxNode, 'from' | 'to'>) {
    let low = 0,
      high = starts.length;
    while (high - low > 1) {
      const mid = (low + high) >>> 1;
      if (starts[mid]! <= start) low = mid;
      else high = mid;
    }
    return { file, start, end, line: low + 1, column: start - starts[low]! + 1 };
  }
  function lines() {
    const result: SourceLocation[] = [];
    for (const [index, start] of starts.entries()) {
      const end = starts[index + 1] ?? source.length;
      for (let i = start; i < end; i++)
        if (!hidden[i] && /\S/u.test(source[i]!)) {
          result.push({ file, start, end, line: index + 1, column: 1 });
          break;
        }
    }
    return result;
  }
  return { location, hide, lines };
}

export function parseRust(
  input: BackendSource,
  cfg: ReadonlySet<string>,
  inherited: ReadonlySet<string> = new Set(),
): RustSyntax {
  const tree = parser.parse(input.source);
  const diagnostics: BackendDiagnostic[] = [],
    items: RustItem[] = [],
    references: RustRef[] = [];
  const { location, hide, lines } = positions(input);
  const invocations: { node: SyntaxNode; scope: string[] }[] = [];
  const shadows = new Set(inherited);
  const reader: RustReader = {
    cfg,
    references,
    location,
    text(node) {
      const value = input.source.slice(node.from, node.to);
      return node.name.endsWith('Identifier') ? value.replace(/^r#/u, '') : value;
    },
    error(node, code, message) {
      if (diagnostics.length < 32) diagnostics.push({ ...location(node), code, message });
    },
  };
  // A token can span several lines. Exclude comments by span, preserving adjacent code and literal contents.
  tree.iterate({
    enter(node) {
      if (node.name === 'LineComment' || node.name === 'BlockComment') {
        if (node.node.parent?.name !== 'BlockComment') hide(node.from, node.to);
      }
      if (node.type.isError)
        reader.error(node.node, 'backend/syntax', 'Invalid or unsupported Rust syntax.');
    },
  });

  function visit(
    node: SyntaxNode,
    scope: string[],
    active: boolean,
    moduleLevel: boolean,
    depth: number,
    override?: string,
    test = false,
  ): void {
    if (depth > 256)
      return reader.error(node, 'backend/syntax', 'Rust syntax exceeds the supported depth.');
    const kind = node.name;
    const wrapper = kind === 'AttributeItem' || kind === 'ExpressionStatement';
    const body =
      kind === 'ModItem'
        ? node.getChild('DeclarationList')
        : kind === 'FunctionItem'
          ? node.getChild('Block')
          : null;
    const attrs = wrapper
      ? node.getChildren('Attribute')
      : body
        ? body.getChildren('InnerAttribute')
        : (kind === 'DeclarationList' && node.parent?.name === 'ModItem') ||
            (kind === 'Block' && node.parent?.name === 'FunctionItem')
          ? []
          : node.getChildren('InnerAttribute');
    if (attrs.length) {
      const config = rustAttributes(attrs, scope, reader);
      override = config.path ?? override;
      test ||= config.test;
      active = active && config.active;
      if (active) references.push(...config.macros);
      else hide(node.from, node.to);
    }
    if (!active && !['SourceFile', 'ModItem', 'AttributeItem', 'DeclarationList'].includes(kind))
      return;
    if (kind === 'MacroDefinition' || kind === 'DeclarativeMacroItem') {
      const id = node.getChild('Identifier') ?? node.getChild('BoundIdentifier');
      if (id) shadows.add([...scope, reader.text(id)].join('::'));
    }
    if (kind === 'ModItem' || (moduleLevel && namedItems.has(kind))) {
      const id = node.getChild(
        typeItems.has(kind)
          ? 'TypeIdentifier'
          : kind === 'MacroDefinition'
            ? 'Identifier'
            : 'BoundIdentifier',
      );
      if (id) {
        const name = reader.text(id);
        const inline = kind === 'ModItem' && !!body;
        if (active && inline && override)
          reader.error(
            node,
            'backend/rust-cfg',
            'A path override is supported only for a file module.',
          );
        if (active || (kind === 'ModItem' && !inline))
          items.push({
            scope,
            name,
            kind: inline ? 'inline' : kind === 'ModItem' ? 'module' : 'item',
            visibility: visibility(node, reader),
            location: location(id),
            ...(kind === 'MacroDefinition' &&
              standardMacro([name]) && { shadowsBuiltin: true as const }),
            ...(override && { path: override }),
            ...(test && kind === 'FunctionItem' && { test: true as const }),
            ...(!active && { inactive: true as const }),
          });
        if (inline) scope = [...scope, name];
      }
    }
    if (kind === 'UseDeclaration' || kind === 'ExternCrateDeclaration')
      return expandImport(node, scope, visibility(node, reader), reader);
    if (kind === 'MacroInvocation') {
      invocations.push({ node, scope });
      return;
    }
    if (
      kind === 'MacroDefinition' ||
      kind === 'DeclarativeMacroItem' ||
      kind === 'Vis' ||
      kind === 'Attribute' ||
      kind === 'InnerAttribute'
    )
      return;
    if (kind === 'ScopedIdentifier' || kind === 'ScopedTypeIdentifier') {
      const segments = pathParts(node, reader);
      const absolute = node.firstChild?.name === '::';
      if (segments.length > 1 || (absolute && segments.length))
        references.push({
          kind: 'path',
          scope,
          segments,
          location: location(node),
          ...(absolute && { absolute: true as const }),
        });
    }
    const nested =
      kind === 'SourceFile' ||
      kind === 'ModItem' ||
      (kind === 'DeclarationList' && moduleLevel) ||
      (wrapper && moduleLevel);
    const parts = children(node);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (part.name === 'InnerAttribute') continue;
      if (part.name === 'Attribute') {
        if (wrapper) continue;
        const list = [part];
        while (parts[i + 1]?.name === 'Attribute') list.push(parts[++i]!);
        const config = rustAttributes(list, scope, reader);
        if (config.active) references.push(...config.macros);
        else {
          while (parts[i + 1] && ![',', '}', ')'].includes(parts[i + 1]!.name)) i++;
          if (parts[i + 1]?.name === ',') i++;
          hide(part.from, parts[i]!.to);
        }
        continue;
      }
      if (part.firstChild || part.name === 'ModItem')
        visit(
          part,
          scope,
          active,
          nested,
          depth + 1,
          wrapper ? override : undefined,
          wrapper && test,
        );
    }
  }
  visit(tree.topNode, [], true, true, 0);
  // An import may shadow a standard macro even before the use declaration.
  for (const ref of references)
    if (ref.kind === 'use') {
      const name = ref.alias ?? ref.segments.at(-1);
      if (name && !['std', 'core', 'alloc'].includes(ref.segments[0]!))
        shadows.add([...ref.scope, name].join('::'));
    }
  for (const { node, scope } of invocations) macroReferences(node, scope, reader, shadows);
  references.sort((a, b) => a.location.start - b.location.start);
  return {
    location: location(tree.topNode),
    meaningfulLines: lines(),
    diagnostics,
    items,
    references,
  };
}
