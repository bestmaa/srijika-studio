import { workspaceBudgetError } from './backend/context-budget.js';
import { traceWorkspaceGraph, type WorkspaceGraphQuery } from './workspace-graph.js';
import type { WorkspaceGraph } from './workspace-graph-model.js';

export function focusedWorkspaceContext(
  graph: WorkspaceGraph,
  options: WorkspaceGraphQuery & { tokens?: number },
) {
  const { node, revision, offset = 0, limit = 50, tokens = 1500 } = options;
  if (!node) throw new Error('Select a qualified --node for compact context.');
  if ((revision !== undefined && revision !== graph.revision) || (offset !== 0 && !revision))
    throw new Error('Restart compact context at the current revision.');
  if (
    !Number.isSafeInteger(tokens) ||
    tokens < 256 ||
    tokens > 24000 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error('Use 256 to 24000 tokens, a nonnegative offset and a page size of 1 to 100.');
  const reached = traceWorkspaceGraph(graph, node);
  const ids = new Map(graph.nodes.map((n) => [n.id, n]));
  const sources = new Map<string, string>();
  const ranks = new Map(reached.map((n, i) => [n, i]));
  for (const edge of graph.edges) {
    const caller = ranks.get(edge.from),
      dep = ranks.get(edge.to);
    if (caller === undefined || dep === undefined || dep >= caller || sources.has(edge.from))
      continue;
    sources.set(edge.from, edge.to);
  }
  const entries = reached.map((id) => {
    const item = ids.get(id)!;
    return {
      id,
      owner: item.app,
      kind: item.kind,
      file: item.location.file,
      line: item.location.line,
      via: sources.get(id),
    };
  });
  if (offset > entries.length) throw new Error('Offset exceeds the current trace.');
  const items: typeof entries = [];
  const result = () => {
    const next = offset + items.length;
    return {
      version: 1,
      revision: graph.revision,
      requiresFullVerification: graph.requiresFullVerification,
      ...(graph.withheld && { withheld: graph.withheld }),
      node,
      total: entries.length,
      tests: entries.filter((x) => x.kind === 'test').length,
      offset,
      truncated: next < entries.length,
      nextOffset: next < entries.length ? next : null,
      items,
    };
  };
  for (const item of entries.slice(offset, offset + limit)) {
    items.push(item);
    if (Buffer.byteLength(JSON.stringify(result())) + 1 > tokens * 3) {
      if (items.length === 1) throw workspaceBudgetError(result());
      items.pop();
      break;
    }
  }
  if (Buffer.byteLength(JSON.stringify(result())) + 1 > tokens * 3)
    throw workspaceBudgetError(result());
  return result();
}
