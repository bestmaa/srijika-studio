import { compareText, digest, type ImpactLocation, type ImpactKind } from './backend/impact.js';
import { validSelection } from './backend/selection.js';
import type { MixedApp } from './mixed-workspace.js';

export interface WorkspaceGraphNode {
  id: string;
  app: string;
  kind: ImpactKind | 'root' | 'database' | 'export' | 'handler' | 'storage';
  label: string;
  location: ImpactLocation;
}
export interface WorkspaceGraphEdge {
  from: string;
  to: string;
  kind:
    'local' | 'package' | 'endpoint' | 'client' | 'database' | 'service' | 'storage' | 'unknown';
  reason: string;
  certainty: 'observed' | 'inferred' | 'unknown';
  location: ImpactLocation;
  revision: string;
}
export interface WorkspaceGraph {
  version: 1;
  revision: string;
  apps: Pick<MixedApp, 'id' | 'kind' | 'root'>[];
  nodes: WorkspaceGraphNode[];
  edges: WorkspaceGraphEdge[];
  requiresFullVerification: boolean;
  withheld?: number;
}

export const qualified = (app: MixedApp, id: string) => app.id + '::' + id;
export const evidence = (app: MixedApp, at: ImpactLocation) => ({
  ...at,
  file: app.root + '/' + at.file,
});

export class GraphBuilder {
  private nodes = new Map<string, WorkspaceGraphNode>();
  private edges: Omit<WorkspaceGraphEdge, 'revision'>[] = [];
  private incomplete = false;

  node(
    app: MixedApp,
    local: string,
    kind: WorkspaceGraphNode['kind'],
    label: string,
    location: ImpactLocation,
  ) {
    const id = qualified(app, local);
    if (
      id.length > 2048 ||
      location.file.length > 1536 ||
      ![app.id, local, label, location.file].every(validSelection)
    ) {
      this.incomplete = true;
      return;
    }
    if (this.nodes.size >= 65536) throw new Error('Workspace graph exceeds 65536 nodes.');
    this.nodes.set(id, { id, app: app.id, kind, label, location });
  }

  edge(
    from: string,
    to: string,
    kind: WorkspaceGraphEdge['kind'],
    reason: string,
    location: ImpactLocation,
    certainty: WorkspaceGraphEdge['certainty'] = 'observed',
  ) {
    if (this.edges.length >= 131072) throw new Error('Workspace graph exceeds 131072 edges.');
    if (!validSelection(location.file)) {
      this.incomplete = true;
      return;
    }
    this.edges.push({
      from,
      to,
      kind,
      reason: validSelection(reason) ? reason : 'Declared connection',
      location,
      certainty,
    });
  }

  unknown(app: MixedApp, from: string, reason: string, location: ImpactLocation) {
    const id = 'mixed/unknown/' + digest(JSON.stringify([from, reason, location])).slice(0, 24);
    this.node(app, id, 'uncertain', reason, location);
    this.edge(from, qualified(app, id), 'unknown', reason, location, 'unknown');
  }

  finish(apps: MixedApp[], hashes: string[]): WorkspaceGraph {
    const nodes = [...this.nodes.values()].sort((a, b) => compareText(a.id, b.id));
    const edges = this.edges
      .filter((e) => this.nodes.has(e.from) && this.nodes.has(e.to))
      .sort(
        (a, b) =>
          compareText(a.from, b.from) ||
          compareText(a.to, b.to) ||
          compareText(a.location.file, b.location.file) ||
          a.location.line - b.location.line ||
          a.location.column - b.location.column,
      );
    const revision = digest(JSON.stringify([1, hashes, nodes, edges]));
    return {
      version: 1,
      revision,
      apps: apps.map(({ id, kind, root }) => ({ id, kind, root })),
      nodes,
      edges: edges.map((edge) => ({ ...edge, revision })),
      requiresFullVerification:
        this.incomplete ||
        edges.length !== this.edges.length ||
        nodes.some((n) => n.kind === 'uncertain') ||
        edges.some((e) => e.certainty === 'unknown'),
    };
  }
}
