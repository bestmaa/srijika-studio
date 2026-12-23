import ts from 'typescript';
import type { PropertySpan } from './impact-cache-storage.js';
import { compareText, digest, type BackendImpactGraph, type ImpactNode } from './impact.js';

// Evidence belongs to the live inspection. It must not create edges or expose source in exports.
interface SourceProperties {
  root: string;
  file: string;
  hash: string;
  positions: Map<string, PropertySpan>;
}

const uses = new WeakMap<ImpactNode, SourceProperties>();
export function recordProperties(
  node: ImpactNode,
  root: string,
  hash: string,
  spans: PropertySpan[] = [],
) {
  uses.set(node, {
    root,
    file: node.location.file,
    hash,
    positions: new Map(spans.map((span) => [span[0], span])),
  });
}

export function sourceProperties(node: ImpactNode) {
  return uses.get(node);
}

export function propertyUse(node: ts.Node) {
  if (ts.isPropertyAccessExpression(node)) return node.name;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
    return node.argumentExpression;
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && !node.dotDotDotToken) {
    const key = node.propertyName ?? node.name;
    if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) return key;
  }
  if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
    if (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) return node.name;
  }
}

export function propertySpan(property: NonNullable<ReturnType<typeof propertyUse>>): PropertySpan {
  const source = property.getSourceFile();
  const quote = ts.isStringLiteralLike(property) ? 1 : 0;
  const start = property.getStart(source) + quote;
  const { line, character } = source.getLineAndCharacterOfPosition(start);
  return [digest(property.text), start, property.getEnd() - quote, line + 1, character + 1];
}

interface Candidate {
  node: ImpactNode;
  reason: string;
  path: string[];
}

export function rankContext<T extends Candidate>(
  graph: BackendImpactGraph,
  target: ImpactNode,
  found: T[],
  order: 'distance' | 'relevance',
) {
  const byDistance = (a: T, b: T) =>
    a.path.length - b.path.length || compareText(a.node.id, b.node.id);
  found.sort(byDistance);
  if (target.kind !== 'field') return found;
  const property = digest(target.label);
  const direct = new Set<string>();
  for (const hit of found) {
    const { node } = hit;
    const source = uses.get(node);
    if (!source || node.location.file === target.location.file) continue;
    const position = source.positions.get(property);
    if (!position) continue;
    const [, start, end, line, column] = position;
    const match = { ...node, location: { file: node.location.file, start, end, line, column } };
    uses.set(match, source);
    hit.node = match;
    hit.reason += ' · matching property name (inferred)';
    direct.add(node.id);
  }
  if (order === 'distance') return found;
  const callers = new Set(graph.edges.filter((e) => direct.has(e.to)).map((e) => e.from));
  const scores = new Map<string, number>();
  let owner = false,
    test = false;
  for (const item of found) {
    const { id, kind } = item.node;
    if (direct.has(id)) {
      if (kind === 'test') {
        scores.set(id, test ? 4 : 1);
        test = true;
      } else {
        scores.set(id, owner ? 3 : 0);
        owner = true;
      }
    } else if (kind === 'test' && callers.has(id)) {
      scores.set(id, 2);
      item.reason += ' · covers a candidate by dependency (inferred)';
    } else if (item.reason === 'Declares field' || id.includes('/implementation/')) {
      scores.set(id, 5);
    }
  }
  return found.sort(
    (a, b) => (scores.get(a.node.id) ?? 6) - (scores.get(b.node.id) ?? 6) || byDistance(a, b),
  );
}
