import { createHash } from 'node:crypto';
import {
  loadWorkspaceGraph,
  type WorkspaceGraph,
  type WorkspaceGraphEdge,
} from '@srijika/developer-engine';

export type ExplorerLink = Pick<WorkspaceGraphEdge, 'to' | 'reason' | 'certainty' | 'kind'>;
export interface ExplorerRow {
  id: string;
  app: string;
  label: string;
  kind: string;
  owner: string;
  location: { file: string; line: number; column: number };
  links: ExplorerLink[];
}
export interface ExplorerGraph {
  revision: string;
  base: string | null;
  dashboard: boolean;
  editor: boolean;
  requiresFullVerification: boolean;
  withheld: number;
  rows: ExplorerRow[];
  removed: string[];
}

const graphBytes = 8 * 1024 * 1024;

type Capabilities = Pick<ExplorerGraph, 'dashboard' | 'editor'>;

function project(graph: WorkspaceGraph, capabilities: Capabilities) {
  const { revision, requiresFullVerification, withheld = 0 } = graph;
  const byId = new Map<string, ExplorerRow>();
  let remaining = graphBytes;
  function charge(value: unknown) {
    remaining -= Buffer.byteLength(JSON.stringify(value));
    if (remaining < 0) throw new Error('View exceeds the graph limit.');
  }
  for (const {
    id,
    app,
    label,
    kind,
    location: { file, line, column },
  } of graph.nodes) {
    const owner =
      file.match(/^.*?(?:features|shared)\/[^/]+(?:\/(?:operations|slots|parts)\/[^/]+)*/)?.[0] ??
      app;
    const row = { id, app, label, kind, owner, location: { file, line, column }, links: [] };
    charge(row);
    byId.set(id, row);
  }
  for (const { from, to, reason, certainty, kind } of graph.edges) {
    const source = byId.get(from);
    const target = byId.get(to);
    if (!source || !target) continue;
    if (reason === 'Owns scene declaration' && source.app === target.app)
      target.owner = source.location.file;
    const link = { to, reason, certainty, kind };
    charge(link);
    source.links.push(link);
  }
  const rows = Array.from(byId.values());
  const hashes = new Map<string, string>();
  const full: ExplorerGraph = {
    revision,
    requiresFullVerification,
    withheld,
    ...capabilities,
    base: null,
    removed: [],
    rows: [],
  };
  remaining = graphBytes - Buffer.byteLength(JSON.stringify(full)) - Math.max(0, rows.length - 1);
  for (const row of rows) {
    const text = JSON.stringify(row);
    remaining -= Buffer.byteLength(text);
    if (remaining < 0) throw new Error('View exceeds the graph limit.');
    hashes.set(row.id, createHash('sha256').update(text).digest('hex'));
  }
  full.rows = rows;
  return { full, hashes };
}

export function explorerGraph(root: string, capabilities: Capabilities) {
  // Keep just IDs and fingerprints for the two most recent revisions.
  const history = new Map<string, Map<string, string>>();
  let pending: Promise<ReturnType<typeof project>> | undefined;
  async function refresh() {
    const current = project(await loadWorkspaceGraph(root, { cache: 'memory' }), capabilities);
    history.delete(current.full.revision);
    history.set(current.full.revision, current.hashes);
    if (history.size > 2) history.delete(history.keys().next().value!);
    return current;
  }
  return async (requested: string): Promise<string> => {
    pending ??= refresh().finally(() => {
      pending = undefined;
    });
    const { hashes, full } = await pending;
    const previous = history.get(requested);
    if (previous) {
      const removed = Array.from(previous.keys()).filter((id) => !hashes.has(id));
      // Deletion and a policy change can coincide, even when nothing is left to withhold.
      // Replace the snapshot instead of echoing a former ID.
      if (!removed.length) {
        const rows = full.rows.filter(({ id }) => hashes.get(id) !== previous.get(id));
        const delta = JSON.stringify({ ...full, base: requested, removed, rows });
        if (Buffer.byteLength(delta) <= graphBytes) return delta;
      }
    }
    return JSON.stringify(full);
  };
}
