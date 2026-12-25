import { join } from 'node:path';
import { digest } from './backend/impact.js';
import { disclosurePolicy, type DisclosurePolicy } from './disclosure.js';
import type { WorkspaceGraph } from './workspace-graph-model.js';

export async function workspaceDisclosure(root: string, graph: WorkspaceGraph) {
  const parent = await disclosurePolicy(root);
  const children = new Map<string, DisclosurePolicy>();
  for (const app of graph.apps) children.set(app.id, await disclosurePolicy(join(root, app.root)));
  const apps = graph.apps.filter(
    (app) =>
      parent.allowsPath(app.root) &&
      parent.allowsText(app.id) &&
      children.get(app.id)!.allowsText(app.id) &&
      children.get(app.id)!.allowsText(app.root),
  );
  const roots = new Map(apps.map((a) => [a.id, a.root + '/']));
  const allowed = (app: string, file: string, text: string) => {
    const prefix = roots.get(app);
    if (!prefix || !parent.allowsPath(file) || !parent.allowsText(text)) return false;
    const child = children.get(app)!;
    return (
      child.allowsText(text) &&
      (!file.startsWith(prefix) || child.allowsPath(file.slice(prefix.length)))
    );
  };
  const nodes = graph.nodes.filter(
    (n) => allowed(n.app, n.location.file, n.label) && allowed(n.app, n.location.file, n.id),
  );
  const ids = new Set(nodes.map((n) => n.id));
  const edges = graph.edges.filter(
    (e) =>
      ids.has(e.from) &&
      ids.has(e.to) &&
      allowed(e.from.split('::')[0]!, e.location.file, e.reason),
  );
  const withheld =
    graph.nodes.length -
    nodes.length +
    graph.edges.length -
    edges.length +
    graph.apps.length -
    apps.length;
  const policies = [parent.revision, ...Array.from(children.values(), (c) => c.revision)];
  if (!withheld && !policies.some(Boolean)) return graph;
  const revision = digest(JSON.stringify([graph.revision, policies, withheld]));
  return {
    ...graph,
    revision,
    nodes,
    apps,
    edges: edges.map((e) => ({ ...e, revision })),
    ...(withheld > 0 && { withheld }),
    requiresFullVerification: graph.requiresFullVerification || withheld > 0,
  };
}

// Cross-file evidence can mention exports that never appeared as graph nodes.
export async function workspaceEvidencePolicy(root: string, graph: WorkspaceGraph) {
  const parent = await disclosurePolicy(root);
  const owners = new Map<string, DisclosurePolicy>();
  for (const app of graph.apps) owners.set(app.id, await disclosurePolicy(join(root, app.root)));
  const active = [parent, ...Array.from(owners.values()).filter((rule) => rule.revision)];
  return {
    allowsText(text: string) {
      return active.every((rule) => rule.allowsText(text));
    },
    allowsExcerpt(owner: string, file: string, source: string) {
      const app = graph.apps.find((entry) => entry.id === owner);
      const child = owners.get(owner);
      if (!app || !child || !file.startsWith(app.root + '/')) return false;
      const local = file.slice(app.root.length + 1);
      return source
        .split(/\r?\n/)
        .every((line) => parent.allowsExcerpt(file, line) && child.allowsExcerpt(local, line));
    },
  };
}
