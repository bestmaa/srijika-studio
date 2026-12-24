import type { DisclosurePolicy } from '../disclosure.js';
import ts from 'typescript';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { digest, type ImpactNode } from './impact.js';
import { propertyUse, propertySpan, sourceProperties } from './context-ranking.js';

const sensitivePath =
  /(?:^|\/)(?:\.|(?:credentials?|secrets?|private|passwords?|tokens?|keys?)(?:[./_-]|$))|[\\:\0\r\n]/iu;
const sensitiveLine =
  /(?:password|secret|token|api[_-]?key|authorization|cookie|private[_ -]?key|(?:bearer|basic)\s+\S+|:\/\/|\?[^?\s]*=)/iu;

function excerpts(file: string, source: string, field: string, policy: DisclosurePolicy) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const positions: Array<{ start: number; line: number; column: number }> = [];
  let truncated = false;
  let withheld = false;
  function visit(node: ts.Node) {
    const key = propertyUse(node);
    if (key?.text === field) {
      // An outer access can appear before its receiver in the syntax tree.
      if (positions.length === 3) truncated = true;
      if (positions.length < 3 || key.getStart(tree) < positions[2]!.start) {
        const [, start, , line, column] = propertySpan(key);
        positions.push({ start, line, column });
        positions.sort((a, b) => a.start - b.start);
        if (positions.length > 3) positions.pop();
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  const lines = source.split(/\r\n|[\r\n\u2028\u2029]/u);
  const matches = positions.map(({ line, column }) => {
    const excerpt = [];
    for (let n = Math.max(1, line - 1); n <= Math.min(lines.length, line + 1); n++) {
      const text = lines[n - 1]!;
      if (sensitiveLine.test(text) || !policy.allowsExcerpt(file, text)) {
        withheld = true;
        continue;
      }
      const start = n === line ? Math.max(0, column - 61) : 0;
      excerpt.push({ line: n, column: start + 1, text: text.slice(start, start + 160) });
    }
    return { line, column, excerpt };
  });
  return {
    confidence: 'inferred' as const,
    matches,
    truncated,
    ...(withheld ? { withheld: true } : {}),
  };
}

export type ContextEvidence = ReturnType<typeof excerpts>;

export async function fieldEvidence(
  root: string,
  target: ImpactNode,
  items: { node: ImpactNode; evidence?: ContextEvidence }[],
  policy: DisclosurePolicy,
) {
  if (target.kind !== 'field') throw new Error('Use --evidence with a field ID.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const field = digest(target.label);
  let remaining = 32 * 1024 * 1024;
  for (const item of items) {
    const { node } = item;
    const record = sourceProperties(node);
    if (!record || record.root !== fs.root || !record.positions.has(field)) continue;
    const { file, hash } = record;
    if (
      file !== node.location.file ||
      file === target.location.file ||
      node.id !== 'file/' + file ||
      sensitivePath.test(file) ||
      !/\.[cm]?[jt]sx?$/i.test(file) ||
      (!node.app && !/^(?:src|app|server|packages|test|tests|e2e)\//.test(file))
    )
      continue;
    const stat = await fs.inspectRegularFile(file);
    if (stat.nlink !== 1) {
      item.evidence = { confidence: 'inferred', matches: [], truncated: false, withheld: true };
      continue;
    }
    const { source, size } = await fs.readText(file, Math.min(remaining, 512 * 1024));
    remaining -= size;
    if (digest(source) !== hash) throw new Error('Stale graph revision. Repeat the first page.');
    const evidence = excerpts(file, source, target.label, policy);
    if (evidence.matches.length) item.evidence = evidence;
  }
}
