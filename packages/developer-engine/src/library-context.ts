import { workspaceBudgetError } from './backend/context-budget.js';
import type { LibraryGraph } from './library-graph.js';

const maxTokens = 24000;

export function libraryContext(graph: LibraryGraph, tokens = 1500) {
  const { version, selector, references, consumers, gaps } = graph;
  if (!selector) throw new Error('Choose a package for library context.');
  if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > maxTokens)
    throw new Error('Use --tokens 1–24000.');
  const downstream = consumers.filter((item) => item.distance > 0);
  const total = references.length + downstream.length;
  function page(count: number, limit = tokens) {
    const imports = references
      .slice(0, count)
      .map((ref) => [
        ref.module,
        ref.exportName,
        ref.localName,
        ref.typeOnly ? 'type' : 'value',
        ref.file,
        ref.line,
        ref.column,
        ref.owner,
      ]);
    const dependents = downstream
      .slice(0, count - imports.length)
      .map((item) => [item.file, item.owner, item.via, item.test]);
    const result = {
      version,
      selector,
      imports,
      dependents,
      omitted: {
        imports: references.length - imports.length,
        dependents: downstream.length - dependents.length,
      },
      gaps,
      budget: { tokens: limit, bytesPerToken: 3, estimatedTokens: 0 },
    };
    // Count the final CLI newline and the serialized estimate itself.
    for (;;) {
      const estimate = Math.ceil((Buffer.byteLength(JSON.stringify(result)) + 1) / 3);
      if (result.budget.estimatedTokens === estimate) return result;
      result.budget.estimatedTokens = estimate;
    }
  }
  let low = Math.min(1, total);
  let result = page(low);
  if (result.budget.estimatedTokens > tokens) {
    // Increasing the cap itself can add another digit to the measured payload.
    while (result.budget.estimatedTokens > result.budget.tokens)
      result = page(low, result.budget.estimatedTokens);
    throw workspaceBudgetError(result);
  }
  // Grow from the first binding, avoiding serialization of the entire graph for small requests.
  let high = Math.min(2, total);
  while (low < high) {
    const next = page(high);
    if (next.budget.estimatedTokens > tokens) break;
    low = high;
    result = next;
    high = Math.min(total, high * 2);
  }
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    const next = page(mid);
    if (next.budget.estimatedTokens <= tokens) {
      result = next;
      low = mid;
    } else high = mid;
  }
  return result;
}
