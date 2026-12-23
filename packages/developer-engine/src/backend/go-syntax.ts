import type { SyntaxNode } from '@lezer/common';
import { parser } from '@lezer/go';
import type { BackendSource } from './analyzer.js';
import { goBuild } from './go-build.js';
import { goTestName } from './go-test-functions.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';

export interface GoOptions {
  os: string;
  arch: string;
  tags: readonly string[];
  tests: boolean;
}

export interface GoSyntax {
  location: SourceLocation;
  meaningfulLines: SourceLocation[];
  diagnostics: BackendDiagnostic[];
  name: string;
  imports: { specifier: string; alias?: string; location: SourceLocation }[];
  exports: string[];
  tests: { name: string; line: number; column: number }[];
}

type Span = Pick<SyntaxNode, 'from' | 'to'>;
function positions({ path: file, source }: BackendSource) {
  const starts = [0];
  for (const line of source.matchAll(/\r\n?|\n/gu)) starts.push(line.index + line[0].length);
  const hidden = new Uint8Array(source.length);
  const hide = ({ from, to }: Span) => hidden.fill(1, from, to);
  function location({ from: start, to: end }: Span) {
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
      for (let i = start; i < end; i++) {
        if (!hidden[i] && /\S/u.test(source[i]!)) {
          result.push({ file, start, end, line: index + 1, column: 1 });
          break;
        }
      }
    }
    return result;
  }
  return { location, hide, lines };
}

function adjacent(node: SyntaxNode, direction: 'prevSibling' | 'nextSibling') {
  let sibling = node[direction];
  while (sibling?.name === 'LineComment' || sibling?.name === 'BlockComment')
    sibling = sibling[direction];
  return sibling;
}

// The parser may mistake the body of 'for range x.Items {}' for a composite
// literal. Check the expression and block on the second parse.
function rangeLoop(node: SyntaxNode) {
  if (node.parent?.name !== 'ForStatement') return;
  const keyword = node.getChild('range');
  if (!keyword || keyword.from !== node.from || keyword.to !== node.to) return;
  const loop = adjacent(node, 'prevSibling');
  if (loop?.name === 'for') return loop.from;
}

function hasRangeShape(loop: SyntaxNode) {
  if (loop.name !== 'for' || loop.parent?.name !== 'ForStatement') return false;
  const operand = adjacent(loop, 'nextSibling');
  return operand?.type.is('Expr') && adjacent(operand, 'nextSibling')?.name === 'Block';
}

// Go inserts semicolons after identifiers. The grammar specializes these names,
// and error recovery can discard a later token before a retry can see it.
// Project them as ordinary identifiers up front. Width and delimiters stay
// unchanged; all names, literals, comments and diagnostics use the original text.
const predeclared = /(?<![\p{L}\p{Nd}_])(?:true|false|nil)(?![\p{L}\p{Nd}_])/gu;

function syntax(text: string, hide: (span: Span) => void) {
  const source = text.replace(predeclared, (name) => '_' + name.slice(1));
  const tree = parser.parse(source);
  let failed = false,
    start = 0;
  const parts: string[] = [];
  const ranges: number[] = [];
  // Retry trailing block comments and ambiguous bare ranges as whitespace.
  tree.iterate({
    enter(node) {
      if (node.type.isError) failed = true;
      if (node.name === 'LineComment' || node.name === 'BlockComment') hide(node);
      const comment =
        node.name === 'BlockComment' &&
        node.to - node.from >= 4 &&
        source.slice(node.to - 2, node.to) === '*/';
      const loop = node.type.isError ? rangeLoop(node.node) : undefined;
      const range = loop !== undefined;
      if (range) ranges.push(loop);
      if (comment || range) {
        parts.push(source.slice(start, node.from));
        const token = source.slice(node.from, node.to);
        parts.push(token.replace(/[^\r\n]/g, ' '));
        start = node.to;
      }
    },
  });
  if (!failed || !parts.length) return tree;
  parts.push(source.slice(start));
  const retry = parser.parse(parts.join(''));
  return ranges.every((at) => hasRangeShape(retry.resolve(at, 1))) ? retry : tree;
}

const identifier = /^[\p{L}_][\p{L}\p{Nd}_]*$/u;
// String and rune tokens can be recovered by the grammar even with missing
// delimiters or invalid escapes. Validate those before binding import names.
const escape = /\\(?:[abfnrtv\\'"]|x[\da-fA-F]{2}|[0-3][0-7]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8})/gu;
function literalContent(literal: string, asImport = false) {
  const quote = literal[0];
  if (literal.length < 2 || literal.at(-1) !== quote) return;
  const body = literal.slice(1, -1);
  if (quote === '\x60') return body.replaceAll('\r', '');
  if (body.includes('\n') || (asImport && body.includes('%'))) return;
  const decoded = body.replace(escape, (token) => {
    if (token.length === 2) {
      if (asImport || ((token[1] === '"' || token[1] === "'") && token[1] !== quote)) return '\\';
      return '_';
    }
    const octal = token.length === 4 && token[1] !== 'x';
    const value = Number.parseInt(token.slice(octal ? 1 : 2), octal ? 8 : 16);
    if (value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return '\\';
    if (!asImport) return '_';
    // Adjacent octal and hex byte escapes can encode a single UTF-8 character.
    if (token.length === 4) return '%' + value.toString(16).padStart(2, '0');
    return encodeURIComponent(String.fromCodePoint(value));
  });
  if (decoded.includes('\\') || (quote === "'" && [...decoded].length !== 1)) return;
  return decoded;
}

function importPath(literal: string) {
  const content = literalContent(literal, true);
  if (!content) return;
  let path = content;
  if (literal[0] !== '\x60') {
    try {
      path = decodeURIComponent(content);
    } catch {
      return;
    }
  }
  if (/[\p{C}\s!"#$%&'()*,:;<=>?[\]\\^\x60{|}\uFFFD]/u.test(path)) return;
  return path;
}

const declarations = new Set(['ConstDecl', 'VarDecl', 'TypeDecl', 'FunctionDecl', 'MethodDecl']);
function exportedNames(node: SyntaxNode, source: string) {
  if (node.name === 'MethodDecl') return [];
  const specs = node.getChild('SpecList') ?? node;
  const items =
    node.name === 'FunctionDecl' ? [node] : specs.getChildren(node.name.replace('Decl', 'Spec'));
  return items
    .flatMap((item) => item.getChildren('DefName'))
    .map((name) => source.slice(name.from, name.to))
    .filter((name) => /^\p{Lu}/u.test(name));
}

export function parseGo(input: BackendSource, options: GoOptions): GoSyntax | undefined {
  const { location, hide, lines } = positions(input);
  const diagnostics: BackendDiagnostic[] = [],
    imports: GoSyntax['imports'] = [],
    tests: GoSyntax['tests'] = [],
    exports: string[] = [];
  function error(at: Span, message = 'Invalid or unsupported Go syntax.') {
    if (diagnostics.length < 32)
      diagnostics.push({ ...location(at), code: 'backend/syntax', message });
  }
  if (!goBuild(input, options, error)) return;
  const source = input.source.replace(/^\uFEFF/u, ' ');
  const tree = syntax(source, hide);
  const text = (span: Span) => source.slice(span.from, span.to);
  const clause = tree.topNode.getChild('PackageClause');
  const pkg = clause?.getChild('DefName');
  const name = pkg ? text(pkg) : '';
  const origin = pkg ?? clause ?? { from: 0, to: 0 };
  if (name === '_' || !identifier.test(name)) error(origin, 'Expected a Go package name.');
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (declarations.has(node.name)) {
      for (const exported of exportedNames(node, source)) exports.push(exported);
      if (input.path.endsWith('_test.go') && node.name === 'FunctionDecl') {
        const test = goTestName(node, text);
        if (test) {
          const { line, column } = location(test);
          tests.push({ name: text(test), line, column });
        }
      }
    } else if (
      !['PackageClause', 'ImportDecl', 'LineComment', 'BlockComment', ';'].includes(node.name)
    )
      error(node);
  }
  tree.iterate({
    enter(ref) {
      if (ref.type.isError) error(ref);
      if (
        ref.name === 'LineComment' &&
        ref.from > origin.from &&
        /^\/\/go:build(?:\s|$)/u.test(text(ref))
      )
        error(ref, 'Place //go:build before the package declaration.');
      if (ref.name === 'String' || ref.name === 'Rune') {
        if (literalContent(text(ref)) === undefined)
          error(ref, 'Invalid or unterminated Go literal.');
      }
      if (ref.name !== 'ImportSpec') return;
      const node = ref.node;
      const literal = node.getChild('String');
      const aliasNode = node.getChild('DefName') ?? node.getChild('.');
      const alias = aliasNode ? text(aliasNode) : undefined;
      const specifier = literal && importPath(text(literal));
      if (!literal || !specifier) return error(literal ?? node, 'Invalid Go import path.');
      if (
        aliasNode &&
        alias !== '.' &&
        (!identifier.test(alias!) || source.slice(aliasNode.to, literal.from).includes('\n'))
      )
        error(aliasNode, 'Invalid Go import alias.');
      imports.push({ specifier, ...(alias && { alias }), location: location(literal) });
    },
  });
  if (!options.tags.includes('cgo') && imports.some((i) => i.specifier === 'C')) return;
  return {
    location: location(origin),
    meaningfulLines: lines(),
    diagnostics,
    name,
    imports,
    exports,
    tests,
  };
}
