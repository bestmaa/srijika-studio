import { workspaceEvidencePolicy } from './workspace-disclosure.js';
import { breakingChanges } from './backend/public-contract.js';
import { digest } from './backend/impact.js';
import { validSelection } from './backend/selection.js';
import { indexWorkspace, traceWorkspaceGraph } from './workspace-graph.js';
import { scriptIndex, packageSurface, signatureChange } from './workspace-signatures.js';

type Severity = 'breaking' | 'additive' | 'unknown' | 'review';
interface Finding {
  severity: Severity;
  node: string;
  subject: string;
  reason: string;
  side: 'before' | 'after';
  symbol?: string;
}

async function snapshot(root: string) {
  const { sources, onScript } = scriptIndex();
  const { graph, inputs } = await indexWorkspace(root, { cache: 'off' }, onScript);
  if (graph.withheld)
    throw new Error('Comparison unavailable under the disclosure policy. Run full verification.');
  const policy = await workspaceEvidencePolicy(root, graph);
  const surface = packageSurface(graph, inputs, sources);
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const apps = new Map(inputs.map((input) => [input.app.id, input]));
  const routes = new Map<string, string>();
  const uncertainRoutes = new Set<string>();
  for (const node of graph.nodes) {
    const app = apps.get(node.app)?.app;
    if (!app || (app.kind !== 'api' && app.kind !== 'service')) continue;
    if (node.kind !== 'route' && !(node.kind === 'contract' && node.id.includes('/contract/')))
      continue;
    const match = /^([A-Z]+) (\/.*)$/.exec(node.label);
    if (!match) {
      if (node.label === 'Dynamic route') uncertainRoutes.add(node.app);
      continue;
    }
    const path = (app.mount?.replace(/\/$/, '') ?? '') + match[2]!;
    const key = app.id + '::' + match[1] + ' ' + path;
    if (routes.has(key)) {
      surface.unknown.add(node.id);
      uncertainRoutes.add(node.app);
    }
    routes.set(key, node.id);
  }
  return { graph, policy, nodes, apps, routes, uncertainRoutes, ...surface };
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;

function changes(before: Snapshot, after: Snapshot) {
  const findings: Finding[] = [];
  function report(
    severity: Severity,
    node: string,
    subject: string,
    reason: string,
    symbol?: string,
    side: Finding['side'] = severity === 'additive' || severity === 'review' ? 'after' : 'before',
  ) {
    if (findings.length >= 16384) throw new Error('Comparison exceeds 16384 findings.');
    findings.push({ severity, node, subject, reason, side, ...(symbol && { symbol }) });
  }
  for (const [name, entry] of before.packages) {
    const next = after.packages.get(name);
    const app = before.nodes.get(entry.node)?.app;
    if (!app) continue;
    if (!next) {
      report(
        after.incomplete.has(app) ? 'unknown' : 'breaking',
        entry.node,
        name,
        'Package entry removed or unresolved',
      );
      continue;
    }
    if (entry.uncertain || next.uncertain) {
      report('unknown', entry.node, name, 'Cannot resolve the public module');
      continue;
    }
    for (const [symbol, shape] of entry.symbols) {
      const current = next.symbols.get(symbol);
      const subject = name + '#' + symbol;
      if (!next.symbols.has(symbol)) {
        report('breaking', entry.node, subject, 'Public export removed', symbol);
        continue;
      }
      const change = signatureChange(shape, current);
      if (change)
        report(
          change,
          entry.node,
          subject,
          change === 'unknown'
            ? 'Unsupported public signature'
            : shape?.kind === 'function' &&
                current?.kind === 'function' &&
                current.parameters.some(
                  (p, index) => !p.optional && (shape.parameters[index]?.optional ?? true),
                )
              ? 'Required parameter added'
              : 'Public signature changed',
          symbol,
        );
      if (shape?.kind !== 'object' || current?.kind !== 'object') continue;
      for (const [key, field] of shape.fields) {
        const updated = current.fields.get(key);
        if (!updated || updated.type !== field.type || updated.optional !== field.optional)
          report(
            'breaking',
            entry.node,
            subject + '.' + key,
            !updated
              ? 'Field removed'
              : updated.type !== field.type
                ? 'Field type changed'
                : updated.optional
                  ? 'Field may now be absent'
                  : 'Field became required',
            symbol,
          );
      }
      for (const [key, field] of current.fields)
        if (!shape.fields.has(key))
          report(
            field.optional ? 'additive' : 'breaking',
            entry.node,
            subject + '.' + key,
            field.optional ? 'Optional field added' : 'Required field added',
            symbol,
          );
    }
    for (const symbol of next.symbols.keys())
      if (!entry.symbols.has(symbol))
        report('additive', next.node, name + '#' + symbol, 'Public export added', symbol);
  }
  for (const [name, entry] of after.packages)
    if (!before.packages.has(name)) report('additive', entry.node, name, 'Package entry added');

  for (const [path, node] of before.routes) {
    if (after.routes.has(path)) continue;
    const app = before.nodes.get(node)!.app;
    if (after.uncertainRoutes.has(app) || after.apps.get(app)?.limited)
      report('unknown', node, path, 'Route may be registered dynamically');
    else report('breaking', node, path, 'Public route removed or renamed');
  }
  for (const [path, node] of after.routes)
    if (!before.routes.has(path)) report('additive', node, path, 'Public route added');

  for (const [id, { contract }] of before.apps) {
    if (!contract) continue;
    const next = after.apps.get(id);
    if (next && !next.contract) {
      report('unknown', id + '::mixed/root', id, 'Public contract unavailable');
      continue;
    }
    if (next?.contract) {
      for (const [resource, prior] of Object.entries(contract.resources)) {
        const current = next.contract.resources[resource];
        if (!current) continue;
        for (const [op, operation] of Object.entries(prior.operations)) {
          const updated = current.operations[op];
          if (!operation.input || !updated?.input) continue;
          for (const [name, field] of Object.entries(updated.input)) {
            const previous = operation.input[name];
            if (!field.required && (!previous || previous.required))
              report(
                'additive',
                id + '::' + resource + '/operation/' + op,
                resource + '.' + op + '.' + name,
                'Optional input accepted',
              );
          }
        }
      }
    }
    for (const { resource, operations, reason } of breakingChanges(
      contract,
      next?.contract ?? { version: 1, resources: {} },
    )) {
      if (reason === 'Operation removed' || reason === 'Route changed') continue;
      const field = reason.startsWith('Field contract changed: ')
        ? reason.split(': ')[1]
        : undefined;
      const op =
        operations.length === 1 && reason !== 'Resource removed' ? operations[0] : undefined;
      const key = id + '::' + resource + (field ? '/field/' + field : op ? '/operation/' + op : '');
      report('breaking', key, key, reason);
    }
  }
  for (const [side, state] of [
    ['before', before],
    ['after', after],
  ] as const) {
    for (const id of state.incomplete)
      report(
        'unknown',
        id + '::mixed/root',
        id,
        'Incomplete package entry coverage',
        undefined,
        side,
      );
    for (const node of state.unknown)
      report('unknown', node, node, 'Dynamic or unresolved reference', undefined, side);
    if (state.graph.requiresFullVerification || state.failed) {
      const node =
        state.graph.nodes.find((n) => n.kind === 'uncertain') ??
        state.graph.nodes.find((n) => n.kind === 'root');
      if (node) report('unknown', node.id, node.id, 'Incomplete static graph', undefined, side);
    }
  }
  const priorEntries = new Set(
    before.graph.edges
      .filter((edge) => edge.from.includes('::mixed/export/'))
      .map((edge) => edge.to),
  );
  for (const { node, name } of after.candidates)
    if (
      !priorEntries.has(node) &&
      !before.unknown.size &&
      !before.graph.requiresFullVerification &&
      !before.incomplete.size &&
      !before.failed
    )
      report(
        'review',
        node,
        name,
        'No incoming module edge. Check external and reflective use manually.',
      );
  return findings;
}

export async function compareWorkspaces(
  previous: string,
  current: string,
  query: { revision?: string; offset?: number; limit?: number } = {},
) {
  const { limit = 40, offset = 0 } = query;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error('Choose a nonnegative offset and a limit of 1 to 100.');
  const before = await snapshot(previous);
  const after = await snapshot(current);
  const revision = digest(JSON.stringify([before.graph.revision, after.graph.revision]));
  if ((offset && !query.revision) || (query.revision !== undefined && query.revision !== revision))
    throw new Error('Repeat the first comparison page for a current revision.');
  const findings = changes(before, after);
  const totals = { breaking: 0, additive: 0, unknown: 0, review: 0 };
  for (const item of findings) totals[item.severity]++;
  if (offset > findings.length) throw new Error('Offset exceeds findings.');
  let bytes = 0,
    remaining = 4000000;
  const items = [];
  for (const finding of findings.slice(offset, offset + limit)) {
    const { node, side, symbol, severity, reason, subject } = finding;
    const state = side === 'before' ? before : after;
    const { graph, nodes, imports } = state;
    const evidence = nodes.get(node);
    if (!evidence || !validSelection(subject.replace(/^[a-z]::/u, '')) || !validSelection(reason))
      throw new Error('Unsafe or unavailable comparison evidence.');
    const truncated = (remaining -= graph.edges.length + graph.nodes.length) < 0;
    const scoped =
      symbol && !truncated
        ? {
            ...graph,
            edges: graph.edges.filter((e) => {
              if (e.to !== node) return true;
              const names = imports.get(
                '/' + e.from.replace('::file/', '/') + ':' + e.location.start,
              );
              return !names || names.has(symbol);
            }),
          }
        : graph;
    const callers = truncated
      ? []
      : traceWorkspaceGraph(scoped, node).filter(
          (id) =>
            id !== node &&
            id.includes('::file/') &&
            nodes.get(id)?.location.file !== evidence.location.file,
        );
    const item = {
      severity,
      subject,
      reason,
      side,
      node,
      location: symbol
        ? (state.locations.get(node + '#' + symbol) ?? evidence.location)
        : evidence.location,
      reachability:
        truncated ||
        severity === 'unknown' ||
        state.unknown.size ||
        state.incomplete.size ||
        graph.requiresFullVerification
          ? 'unknown'
          : severity === 'review'
            ? 'manual-review'
            : callers.length
              ? 'static'
              : 'entry-point',
      callers: callers.slice(0, 10),
      callersTruncated: truncated || callers.length > 10,
    };
    const text = JSON.stringify(item);
    if (!before.policy.allowsText(text) || !after.policy.allowsText(text))
      throw new Error('Comparison withheld by the disclosure policy. Run full verification.');
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > 80 * 1024) break;
    items.push(item);
  }
  if (!items.length && offset < findings.length) throw new Error('Comparison item too large.');
  const next = offset + items.length;
  return {
    version: 1,
    revision,
    before: before.graph.revision,
    after: after.graph.revision,
    totals,
    requiresFullVerification: totals.unknown > 0 || items.some((item) => item.callersTruncated),
    offset,
    nextOffset: next < findings.length ? next : null,
    items,
  };
}
