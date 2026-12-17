import ts from 'typescript';
import type { SourceLocation } from './model.js';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { digest, sourceAt, type ImpactLocation } from './impact.js';

export async function jsonLocations(
  fs: SrijikaProjectFileSystem,
  file: string,
  hashes: string[],
  limit = 256 * 1024,
) {
  const { source } = await fs.readText(file, limit);
  hashes.push(file + ':' + digest(source));
  const lookup = jsonSpans(file, source);
  const at = (...path: (string | number)[]) => lookup(path) ?? sourceAt(file);
  return Object.assign(at, { source });
}

export function jsonSpans(file: string, source: string) {
  const tree = ts.parseJsonText(file, source);
  const spans = new Map<string, SourceLocation>();
  function add(node: ts.Node, path: (number | string)[]) {
    if (path.length > 12) return;
    const start = node.getStart(tree),
      end = node.getEnd();
    const pos = tree.getLineAndCharacterOfPosition(start);
    spans.set(JSON.stringify(path), {
      file,
      line: pos.line + 1,
      column: pos.character + 1,
      start,
      end,
    });
    if (ts.isObjectLiteralExpression(node)) {
      for (const item of node.properties)
        if (ts.isPropertyAssignment(item) && ts.isStringLiteral(item.name))
          add(item.initializer, [...path, item.name.text]);
    } else if (ts.isArrayLiteralExpression(node))
      node.elements.forEach((item, i) => add(item, [...path, i]));
  }
  const statement = tree.statements[0];
  if (statement && ts.isExpressionStatement(statement)) add(statement.expression, []);
  return (path: readonly (string | number)[]) => spans.get(JSON.stringify(path));
}

export function locateSource(file: string, source: string) {
  const lines = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') lines.push(i + 1);
  return (line: number, column: number): ImpactLocation => {
    const start = (lines[line - 1] ?? 0) + column - 1;
    const token = source.slice(start, Math.min(lines[line] ?? source.length, start + 4096));
    const length =
      /^(?:"(?:[^"\\]|\\.)*"|\x60[^\x60]*\x60|[\p{L}\p{N}_.]+)/u.exec(token)?.[0].length ?? 1;
    return { ...sourceAt(file, line, column), start, end: Math.min(start + length, source.length) };
  };
}
