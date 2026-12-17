import type { AdminResources } from './admin.js';
import type { BackendImpactGraph } from './impact.js';
import { digest, compareText } from './impact.js';

export function operatorGraph(
  graph: BackendImpactGraph,
  allowed: AdminResources,
  apps: readonly string[],
) {
  const nodes = new Map<string, { id: string; kind: string; label: string; app?: string }>(),
    edges = new Map<string, { from: string; to: string; reason: string }>();
  function add(id: string, kind: string, label: string, app?: string) {
    nodes.set(id, { id, kind, label, ...(app && { app }) });
  }
  function link(from: string, to: string, reason: string) {
    edges.set(JSON.stringify([from, to, reason]), { from, to, reason });
  }
  for (const [r, { operations }] of Object.entries(allowed)) {
    add(r, 'resource', r);
    for (const [op, { fields }] of Object.entries(operations)) {
      const operation = r + '/operation/' + op,
        client = r + '/client/' + op;
      add(operation, 'operation', r + ' · ' + op);
      add(client, 'client', r + '.' + op);
      const grant = r + '/grant/' + op,
        contract = r + '/contract/' + op;
      add(grant, 'grant', r + '.' + op + ' access');
      add(contract, 'contract', r + '.' + op + ' contract');
      link(operation, grant, 'Checks route access');
      link(contract, operation, 'Describes operation');
      link(client, contract, 'Uses public contract');
      link(client, operation, 'Calls operation');
      link(operation, r, 'Registered on resource');
      for (const [name, field] of Object.entries(fields)) {
        if (!field.read && !field.write) continue;
        const id = r + '/field/' + name;
        add(id, 'field', r + '.' + name);
        if (op !== 'delete' && field.read) link(operation, id, 'May return field');
        if (field.write) link(operation, id, 'Validates writable input');
        if (op === 'list' && field.filter) {
          const filter = r + '/filter/' + name;
          add(filter, 'filter', r + '.' + name + ' filter');
          link(filter, id, 'Filters field');
          link(operation, filter, 'Accepts filter');
        }
      }
    }
  }
  const screens = new Map(
    graph.nodes
      .filter((n) => n.kind === 'screen' && n.app && apps.includes(n.app))
      .map((n) => [n.id, n]),
  );
  for (const edge of graph.edges) {
    const screen = screens.get(edge.from);
    if (!screen || !nodes.has(edge.to) || nodes.get(edge.to)?.kind !== 'client') continue;
    const resource = edge.to.split('/')[0]!,
      id = 'screen/' + screen.app + '/' + resource;
    add(id, 'screen', screen.app + ' · ' + resource, screen.app);
    link(id, edge.to, 'Uses published client');
  }
  const view = {
    nodes: [...nodes.values()].sort((a, b) => compareText(a.id, b.id)),
    edges: [...edges.entries()].sort(([a], [b]) => compareText(a, b)).map(([, e]) => e),
  };
  return { ...view, revision: digest(JSON.stringify(view)) };
}
