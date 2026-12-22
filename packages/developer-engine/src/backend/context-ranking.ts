import ts from 'typescript';
import { compareText, digest, type BackendImpactGraph, type ImpactNode } from './impact.js';

// Evidence belongs to the live inspection. It must not create edges or expose source in exports.
const uses = new WeakMap<ImpactNode, ReadonlySet<string>>();
export function recordProperties(node: ImpactNode, hashes?: string[]) {
  if (hashes?.length) uses.set(node, new Set(hashes));
}

export function propertyUse(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
    return node.argumentExpression.text;
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && !node.dotDotDotToken) {
    const key = node.propertyName ?? node.name;
    if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) return key.text;
  }
  if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
    if (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) return node.name.text;
  }
  return undefined;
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
  if (order === 'distance' || target.kind !== 'field') return found;
  const property = digest(target.label);
  const direct = new Set(
    found
      .filter(
        ({ node }) => node.location.file !== target.location.file && uses.get(node)?.has(property),
      )
      .map(({ node }) => node.id),
  );
  const callers = new Set(graph.edges.filter((e) => direct.has(e.to)).map((e) => e.from));
  const scores = new Map<string, number>();
  let owner = false,
    test = false;
  for (const item of found) {
    const { id, kind } = item.node;
    if (direct.has(id)) {
      item.reason += ' · matching property name (inferred)';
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
