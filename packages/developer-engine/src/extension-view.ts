import type { ExtensionDiagnostic, ExtensionLocation } from './extension.js';

export interface InspectionLocation extends ExtensionLocation {
  start?: number;
  end?: number;
}
export interface InspectionSource {
  id: string;
  app: string;
  kind: string;
  label: string;
  location: InspectionLocation;
}
export interface InspectionNode extends InspectionSource {
  owner: string;
}
export interface InspectionEdge {
  from: string;
  to: string;
  kind: string;
  reason: string;
  certainty: 'observed' | 'inferred' | 'unknown';
  location: InspectionLocation;
  revision: string;
}
export interface InspectionGraph {
  version: 1;
  revision: string;
  nodes: readonly InspectionSource[];
  edges: readonly InspectionEdge[];
  requiresFullVerification: boolean;
  withheld?: number;
}
export interface InspectionQuery {
  id: string;
  revision?: string;
  limit?: number;
}
export interface InspectionSelection {
  version: 1;
  revision: string;
  status: 'ready' | 'stale' | 'unavailable';
  selected: InspectionNode | null;
  related: readonly InspectionNode[];
  edges: readonly InspectionEdge[];
  assets: readonly string[];
  diagnostics: readonly ExtensionDiagnostic[];
  incomplete: boolean;
  truncated: boolean;
}

function safe(text: string, limit: number) {
  return (
    typeof text === 'string' &&
    !!text &&
    text.length <= limit &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text)
  );
}
function span(value: InspectionLocation): InspectionLocation | undefined {
  const { file, line, column, endLine, endColumn, start, end } = value;
  const positive = (n: number | undefined): n is number =>
    n !== undefined && Number.isSafeInteger(n) && n > 0;
  if (
    !safe(file, 1536) ||
    /[\\:<>|?*]/.test(file) ||
    file.split('/').some((p) => !p || p === '.' || p === '..' || /[. ]$/.test(p)) ||
    !positive(line) ||
    !positive(column)
  )
    return;
  return Object.freeze({
    file,
    line,
    column,
    ...(positive(endLine) &&
      positive(endColumn) &&
      (endLine > line || (endLine === line && endColumn >= column)) && { endLine, endColumn }),
    ...(start !== undefined &&
      end !== undefined &&
      Number.isSafeInteger(start) &&
      Number.isSafeInteger(end) &&
      start >= 0 &&
      end >= start && { start, end }),
  });
}
function project(node: InspectionSource, declaredOwner?: string): InspectionNode | undefined {
  const { id, app, kind, label } = node;
  const location = span(node.location);
  if (!location || !safe(id, 2048) || !safe(app, 64) || !safe(label, 2048) || !safe(kind, 64))
    return;
  const owner =
    declaredOwner ??
    location.file.match(
      /^.*?(?:features|shared)\/[^/]+(?:\/(?:operations|slots|parts)\/[^/]+)*/,
    )?.[0] ??
    app;
  return Object.freeze({ id, app, kind, label, owner, location });
}

/** Select a small, detached snapshot from a trusted, disclosure-filtered workspace graph. */
export function selectInspection(
  graph: InspectionGraph | undefined,
  { id, revision, limit = 16 }: InspectionQuery,
  diagnostics: readonly ExtensionDiagnostic[] = [],
): InspectionSelection {
  const related: InspectionNode[] = [],
    edges: InspectionEdge[] = [],
    assets: string[] = [],
    notices: ExtensionDiagnostic[] = [];
  const result: InspectionSelection = {
    version: 1,
    revision: graph?.revision ?? '',
    status: 'unavailable',
    selected: null,
    related,
    edges,
    assets,
    diagnostics: notices,
    incomplete: true,
    truncated: false,
  };
  function finish() {
    Object.freeze(related);
    Object.freeze(edges);
    Object.freeze(assets);
    Object.freeze(notices);
    return Object.freeze(result);
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 32)
    throw new Error('Choose 1 to 32 inspection links.');
  if (!graph || graph.version !== 1 || !safe(id, 2048) || !/^[a-f0-9]{64}$/.test(graph.revision))
    return finish();
  if (revision !== undefined && revision !== graph.revision) {
    result.status = 'stale';
    return finish();
  }
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const owners = new Map<string, string>();
  for (const edge of graph.edges) {
    if (edge.revision !== graph.revision || edge.reason !== 'Owns scene declaration') continue;
    const owner = nodes.get(edge.from);
    if (!owner || owner.app !== nodes.get(edge.to)?.app || !span(owner.location)) continue;
    owners.set(edge.to, owner.location.file);
  }
  const source = nodes.get(id);
  const selected = source && project(source, owners.get(id));
  if (!selected || nodes.size !== graph.nodes.length) return finish();
  result.status = 'ready';
  result.selected = selected;
  result.incomplete =
    graph.requiresFullVerification || !!graph.withheld || selected.kind === 'uncertain';
  const encoder = new TextEncoder();
  const fits = () => encoder.encode(JSON.stringify(result)).length <= 32768;
  const seen = new Set([id]);
  if (selected.kind === 'asset') assets.push(id);
  if (!fits()) throw new Error('Inspection selection too large.');
  for (const edge of graph.edges) {
    const { from, to, kind, reason, certainty } = edge;
    if (from !== id && to !== id) continue;
    if (edges.length >= limit) {
      result.truncated = true;
      break;
    }
    const other = nodes.get(from === id ? to : from);
    const node = other && project(other, owners.get(other.id));
    const location = span(edge.location);
    if (
      !node ||
      !location ||
      edge.revision !== graph.revision ||
      !safe(kind, 64) ||
      !safe(reason, 1024) ||
      !['observed', 'inferred', 'unknown'].includes(certainty)
    ) {
      result.incomplete = true;
      continue;
    }
    if (certainty === 'unknown' || node.kind === 'uncertain') result.incomplete = true;
    edges.push(
      Object.freeze({ from, to, kind, reason, certainty, location, revision: graph.revision }),
    );
    const fresh = !seen.has(node.id);
    if (fresh) {
      related.push(node);
      seen.add(node.id);
      if (node.kind === 'asset') assets.push(node.id);
    }
    if (!fits()) {
      edges.pop();
      if (fresh) {
        related.pop();
        if (node.kind === 'asset') assets.pop();
      }
      result.truncated = true;
      break;
    }
  }
  if (diagnostics.length > 256) result.truncated = true;
  for (const { code, message, severity, location: at } of diagnostics.slice(0, 256)) {
    if (!at || at.file !== selected.location.file) continue;
    if (notices.length >= 16) {
      result.truncated = true;
      break;
    }
    const location = span(at);
    if (
      !location ||
      !safe(code, 64) ||
      !safe(message, 2048) ||
      !['error', 'warning', 'info'].includes(severity)
    ) {
      result.incomplete = true;
      continue;
    }
    notices.push(Object.freeze({ code, message, severity, location }));
    if (!fits()) {
      notices.pop();
      result.truncated = true;
      break;
    }
  }
  return finish();
}

export interface InspectionView {
  show(selection: InspectionSelection): void | Promise<void>;
}

/** A view gets only its projection. No absolute root, write access or editor service is injected. */
export async function presentInspection(
  selection: InspectionSelection,
  view?: InspectionView,
): Promise<'shown' | 'unavailable'> {
  if (!view) return 'unavailable';
  function freeze(value: unknown) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const item of Object.values(value)) freeze(item);
  }
  try {
    // Structured transport drops property descriptors and frozen flags.
    const copy = structuredClone(selection);
    freeze(copy);
    await view.show(copy);
    return 'shown';
  } catch {
    return 'unavailable';
  }
}
