import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { workspaceMarkerKind } from '../workspace-markers.js';
import { loadProjectImpact, readContextPage } from './context.js';
import { contextAcknowledgement } from './context-session.js';
import { inspectGraph, validSelection } from './selection.js';

import { validateLiveQuery, type LiveQuery } from './live-input.js';

async function snapshot(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const kind = await workspaceMarkerKind(fs);
  if (!kind || fs.root !== root) throw new Error('Select a marked project root.');
  if (kind === 'workspace' || kind === 'api') {
    const result = await inspectGraph(root);
    return {
      kind,
      graph: result.graph,
      backend: result.details ? result.backend : undefined,
      restricted: result.filtered,
    };
  }
  const { graph } = await loadProjectImpact(root);
  return { kind, graph, backend: undefined, restricted: false };
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

async function page(root: string, q: LiveQuery, view: Snapshot) {
  if ((view.kind === 'workspace' || view.kind === 'api') && !validSelection(q.selector))
    throw new Error('Select a graph ID, a project path or a route.');
  const reply = await readContextPage(root, view.graph, q.selector, {
    compactV2: true,
    restricted: view.restricted,
    ...(view.backend && { backend: view.backend }),
    ...(q.revision && { revision: q.revision }),
    ...(q.tokens && { tokens: q.tokens }),
    ...(q.limit && { limit: q.limit }),
  });
  if (q.ack && q.ack === contextAcknowledgement(reply))
    return { session: 'unchanged' as const, base: q.ack };
  return reply;
}

export type LiveReply = Awaited<ReturnType<typeof page>>;

// Only requests queued before sampling starts share a snapshot. A late arrival
// must observe saves that may have occurred during an earlier inspection.
export async function liveReader(root: string) {
  const initial = await snapshot(root);
  const kind = initial.kind;
  type Pending = {
    query: LiveQuery;
    resolve: (result: LiveReply) => void;
    reject: (error: unknown) => void;
  };
  const pending: Pending[] = [];
  let running = false;
  let stopped = false;
  let warm = false;
  let samples = 1;
  function schedule() {
    if (running || stopped) return;
    running = true;
    setImmediate(() => void flush());
  }
  async function flush() {
    const batch = pending.splice(0);
    warm = false;
    try {
      if (stopped) throw new Error('Inspection session stopped.');
      samples++;
      const view = await snapshot(root);
      if (view.kind !== kind)
        throw new Error('Project marker changed. Restart the inspection session.');
      for (const item of batch) {
        try {
          item.resolve(await page(root, item.query, view));
        } catch (error) {
          item.reject(error);
        }
      }
    } catch (error) {
      for (const item of batch) item.reject(error);
    } finally {
      running = false;
      if (pending.length || warm) schedule();
    }
  }
  return {
    read(query: LiveQuery) {
      return new Promise<LiveReply>((resolve, reject) => {
        validateLiveQuery(query);
        if (stopped || pending.length >= 32)
          throw new Error('Inspection session is busy or closed.');
        pending.push({ query, resolve, reject });
        schedule();
      });
    },
    warm() {
      warm = true;
      schedule();
    },
    watched: [...new Set(initial.graph.nodes.map((node) => node.location.file))].slice(0, 512),
    samples: () => samples,
    stop() {
      stopped = true;
      for (const item of pending.splice(0)) item.reject(new Error('Inspection session stopped.'));
    },
  };
}

export async function readLocalCompact(root: string, query: LiveQuery) {
  validateLiveQuery(query);
  return page(root, query, await snapshot(root));
}
