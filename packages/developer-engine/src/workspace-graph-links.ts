import { clientArtifacts } from './backend/client-artifact.js';
import { samePath } from './backend/context-source.js';
import { digest, sourceAt, type ImpactEdge, type ImpactLocation } from './backend/impact.js';
import { qualified, evidence, type GraphBuilder } from './workspace-graph-model.js';
import type { GraphInput } from './workspace-graph-inputs.js';

export function packageLinks(builder: GraphBuilder, inputs: GraphInput[]) {
  const packages = new Map<string, GraphInput[]>();
  for (const input of inputs) {
    const { app, pkg } = input;
    if (!pkg?.name) continue;
    const list = packages.get(pkg.name) ?? [];
    list.push(input);
    packages.set(pkg.name, list);
    const at = evidence(app, sourceAt('package.json'));
    builder.node(app, 'mixed/manifest', 'logic', 'package.json', at);
    for (const [key, entry] of pkg.entries) {
      const location = evidence(app, entry.at);
      const id = 'mixed/export/' + key;
      builder.node(app, id, 'export', key, location);
      builder.edge(
        qualified(app, id),
        qualified(app, 'file/' + entry.file),
        'package',
        'Exports public entry',
        location,
      );
      builder.edge(
        qualified(app, id),
        qualified(app, 'mixed/manifest'),
        'package',
        'Declared in package manifest',
        location,
      );
    }
  }
  for (const { app, pkg, links } of inputs) {
    for (const { kind, target, at } of links) {
      if (kind !== 'import' || !target || target.startsWith('.') || target.startsWith('/'))
        continue;
      const parts = target.split('/');
      const name = parts.splice(0, target.startsWith('@') ? 2 : 1).join('/');
      const destinations = packages.get(name) ?? [];
      if (!destinations.length && !pkg?.local.has(name)) continue;
      const key = parts.length ? './' + parts.join('/') : '.';
      const from = qualified(app, 'file/' + at.file);
      const where = evidence(app, at);
      const dest = destinations.length === 1 ? destinations[0] : undefined;
      if (!dest?.pkg?.entries.has(key))
        builder.unknown(app, from, 'Missing, private or ambiguous package entry', where);
      else
        builder.edge(
          from,
          qualified(dest.app, 'mixed/export/' + key),
          'package',
          'Imports public package entry',
          where,
        );
    }
  }
}

export function clientLinks(builder: GraphBuilder, inputs: GraphInput[]) {
  const hasCopies = inputs.some((input) => input.clients.size);
  // Only compare saved public client bytes. Never load an installed package
  // or assume a provider from a resource or factory name.
  const providers = new Map<string, GraphInput[]>();
  for (const input of inputs)
    if (hasCopies && input.contract) {
      const artifacts = clientArtifacts(input.contract);
      for (const file of ['client.ts', 'client.mjs'] as const) {
        const hash = digest(artifacts[file]);
        const matches = providers.get(hash) ?? [];
        matches.push(input);
        providers.set(hash, matches);
      }
    }
  for (const { app, clients, graph, links } of inputs) {
    const known = new Map<string, Set<string>>();
    for (const [file, hash] of clients) {
      const from = qualified(app, 'file/' + file);
      const at = evidence(app, sourceAt(file));
      const candidates = providers.get(hash) ?? [];
      // A stale bound client must never silently move to a different provider
      // whose current contract still matches the old bytes.
      const scoped = /(?:^|\/)services\/([^/]+)\/client\.(?:ts|mjs)$/u.exec(file)?.[1];
      const local = app.kind === 'service' && file.startsWith('packages/api-client/');
      const targets = local
        ? candidates.filter(({ app: provider }) => provider.id === app.id)
        : scoped
          ? candidates.filter(
              ({ app: provider }) => provider.id === scoped && app.dependsOn?.includes(scoped),
            )
          : candidates;
      if (targets.length !== 1)
        builder.unknown(app, from, 'Unmatched or ambiguous generated client', at);
      for (const target of targets) {
        for (const node of target.graph.nodes)
          if (node.kind === 'client') {
            const ids = known.get('file/' + file) ?? new Set<string>();
            ids.add(node.id);
            known.set('file/' + file, ids);
            builder.edge(
              from,
              qualified(target.app, node.id),
              'client',
              'Matches generated public client',
              at,
              targets.length === 1 ? 'inferred' : 'unknown',
            );
          }
      }
    }
    const imports = new Map<string, Set<string>>();
    for (const edge of graph.edges) {
      const ids = imports.get(edge.from) ?? new Set<string>();
      ids.add(edge.to);
      imports.set(edge.from, ids);
    }
    for (const link of links) {
      if (link.kind !== 'operation' || !link.target) continue;
      const file = 'file/' + link.at.file;
      const ids = imports.get(file);
      const op = link.target;
      if (!ids?.has(op) && ![...(ids ?? [])].some((id) => known.get(id)?.has(op)))
        builder.unknown(
          app,
          qualified(app, file),
          'Unresolved generated client operation',
          evidence(app, link.at),
        );
    }
  }
}

function mountedRoutes(inputs: GraphInput[]) {
  return inputs.flatMap(({ app, graph }) => {
    if (app.kind !== 'api' && app.kind !== 'service') return [];
    const prefix = app.mount?.replace(/\/$/, '') ?? '';
    return graph.nodes.flatMap((node) => {
      if (!(node.kind === 'contract' && node.id.includes('/contract/')) && node.kind !== 'route')
        return [];
      const route = /^(Static assets )?([A-Z]+) (\/.*)$/.exec(node.label);
      if (!route) return [];
      return [
        {
          app,
          id: qualified(app, node.id),
          method: route[2]!,
          path: prefix + route[3]!,
          staticAssets: !!route[1],
        },
      ];
    });
  });
}

const position = (at: ImpactLocation) => at.file + ':' + at.start;
export function requestLinks(builder: GraphBuilder, inputs: GraphInput[]) {
  const resolved = new Set<string>();
  const localEndpoints = new Set<ImpactEdge>();
  const routes = mountedRoutes(inputs);
  let remaining = 4000000;
  for (const { app, graph, links, native } of inputs) {
    const requests = new Map(
      graph.nodes.filter((n) => n.kind === 'request').map((n) => [position(n.location), n.id]),
    );
    const matched = new Map<string, ImpactEdge | null>();
    const unresolved = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.reason === 'Matches local route')
        matched.set(edge.from, matched.has(edge.from) ? null : edge);
      if (edge.to === 'uncertain/' + edge.from) unresolved.add(edge.from);
    }
    for (const link of links) {
      if (link.kind !== 'request') continue;
      const id = requests.get(position(link.at));
      if (!id) continue;
      const from = qualified(app, id);
      const targets = new Set<string>();
      let complete = true;
      for (const { method, target } of link.variants ?? [link]) {
        if (!method || !target) {
          complete = false;
          break;
        }
        remaining -= routes.length;
        if (remaining < 0) throw new Error('Too many workspace request and route combinations.');
        const hits = routes.filter(
          (r) => r.app !== app && r.method === method && samePath(target, r),
        );
        if (hits.length !== 1) complete = false;
        for (const hit of hits) targets.add(hit.id);
      }
      if (!targets.size) {
        // A service frontend can call its own unprefixed API. Check all variants
        // before disclosure removes any competing or unresolved evidence.
        const match = matched.get(id);
        if (
          native &&
          match &&
          !unresolved.has(id) &&
          position(match.location) === position(link.at)
        )
          localEndpoints.add(match);
        else if (native && match === null)
          builder.unknown(app, from, 'Ambiguous local request', evidence(app, link.at));
        continue;
      }
      const at = evidence(app, link.at);
      for (const to of targets)
        builder.edge(
          from,
          to,
          'endpoint',
          'Matches a mounted public route',
          at,
          complete && targets.size === 1 && !matched.has(id) ? 'inferred' : 'unknown',
        );
      if (matched.has(id)) builder.unknown(app, from, 'Local and mounted routes may overlap', at);
      else if (targets.size > 1) builder.unknown(app, from, 'Ambiguous mounted request', at);
      else if (complete) resolved.add(qualified(app, 'uncertain/' + id));
    }
  }
  return { resolved, localEndpoints };
}
