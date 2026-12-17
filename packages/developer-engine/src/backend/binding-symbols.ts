import ts from 'typescript';
import type { BackendTarget } from './binding-plan.js';

function exportsIn(file: string, source: string, positions?: Map<string, number>) {
  const names = new Set<string>();
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const node of tree.statements) {
    if (!ts.canHaveModifiers(node)) continue;
    const modifiers = ts.getModifiers(node);
    if (
      !modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ||
      modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
    )
      continue;
    if (ts.isFunctionDeclaration(node) && node.body && node.name) {
      names.add(node.name.text);
      positions?.set(node.name.text, node.name.getStart(tree));
    }
    if (ts.isVariableStatement(node)) {
      for (const { name, initializer } of node.declarationList.declarations)
        if (
          ts.isIdentifier(name) &&
          initializer &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        ) {
          names.add(name.text);
          positions?.set(name.text, name.getStart(tree));
        }
    }
  }
  return names;
}

function blockEnd(text: string, start: number, nested: boolean) {
  let depth = 1;
  for (let i = start + 2; i < text.length; i++) {
    if (text.startsWith('*/', i)) {
      if (--depth === 0) return i + 2;
      i++;
    } else if (nested && text.startsWith('/*', i)) {
      depth++;
      i++;
    }
  }
  return text.length;
}

function quotedEnd(text: string, start: number, close: string, raw: boolean) {
  for (let i = start; i < text.length; i++) {
    if (text.startsWith(close, i)) return i + close.length;
    if (!raw && text[i] === '\\') i++;
  }
  return text.length;
}

// A passive declaration check. The target compiler verifies signatures and executable bodies.
function declarations(
  source: string,
  target: Exclude<BackendTarget, 'typescript'>,
  preserve = false,
) {
  const python = target === 'python';
  const rust = target === 'rust';
  const tokens = python
    ? /#|"""|'''|"|'/gu
    : rust
      ? /\/\/|\/\*|r#{0,255}"|"|'(?:\\.|[^'\\\n])'|[{}]/gu
      : /\/\/|\/\*|\x60|"|'|[{}]/gu;
  let out = '';
  let depth = 0;
  let from = 0;
  for (let m = tokens.exec(source); m; m = tokens.exec(source)) {
    const token = m[0];
    if (!depth) {
      if (preserve) out = out.padEnd(from);
      out += source.slice(from, m.index) + ' ';
    }
    if (token === '{') depth++;
    else if (token === '}') depth = Math.max(0, depth - 1);
    else if (token === '#' || token === '//') {
      const end = source.indexOf('\n', m.index);
      tokens.lastIndex = end < 0 ? source.length : end;
    } else if (token === '/*') tokens.lastIndex = blockEnd(source, m.index, rust);
    else if (token.startsWith('r'))
      tokens.lastIndex = quotedEnd(source, tokens.lastIndex, '"' + token.slice(1, -1), true);
    else if (!rust || token === '"')
      tokens.lastIndex = quotedEnd(source, tokens.lastIndex, token, token === '\x60');
    from = tokens.lastIndex;
  }
  return depth ? out : (preserve ? out.padEnd(from) : out) + source.slice(from);
}

function declarationPattern(target: BackendTarget, exported: boolean) {
  const pattern =
    exported && target === 'rust'
      ? /^[ \t]*pub\s+(?:async\s+)?fn\s+(\w+)\s*\(/gmu
      : exported && target === 'go'
        ? /^[ \t]*func\s+([A-Z]\w*)\s*\(/gmu
        : target === 'rust'
          ? /^[ \t]*(?:pub(?:\(crate\))?\s+)?(?:async\s+)?fn\s+(\w+)\s*\(/gmu
          : target === 'go'
            ? /^[ \t]*func\s+(\w+)\s*\(/gmu
            : /^(?:async\s+)?def\s+(\w+)\s*\(/gmu;
  return pattern;
}
export function implementationNames(
  target: BackendTarget,
  file: string,
  source: string,
  exported = false,
) {
  if (target === 'typescript') return exportsIn(file, source);
  return new Set(
    Array.from(
      declarations(source, target).matchAll(declarationPattern(target, exported)),
      (m) => m[1]!,
    ),
  );
}

export function implementationLocation(
  target: BackendTarget,
  file: string,
  source: string,
  symbol: string,
) {
  let start: number | undefined;
  if (target === 'typescript') {
    const positions = new Map<string, number>();
    exportsIn(file, source, positions);
    start = positions.get(symbol);
  } else {
    const pattern = new RegExp(declarationPattern(target, false).source, 'dgmu');
    for (const m of declarations(source, target, true).matchAll(pattern)) {
      if (m[1] !== symbol) continue;
      if (start !== undefined) return;
      start = m.indices?.[1]?.[0];
    }
  }
  if (start === undefined || source.slice(start, start + symbol.length) !== symbol) return;
  return {
    file,
    start,
    end: start + symbol.length,
    line: source.slice(0, start).split('\n').length,
    column: start - source.lastIndexOf('\n', start - 1),
  };
}
