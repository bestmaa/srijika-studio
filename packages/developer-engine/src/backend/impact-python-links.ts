import type { BindingPlan } from './binding-plan.js';
import type { GatewayContract } from './gateway-contract.js';
import { routeId } from './impact-bindings.js';
import type { PythonGraph, Unit } from './impact-python.js';
import type { BackendResource } from './model.js';

type Binding = { file: string; symbol: string };
type Action = { id: string; resource: BackendResource; call?: string; row?: string };
const adapters = new Set([
  'create_service',
  'Service',
  'adapter.bind',
  'adapter.running',
  'adapter.sync_running',
  'asgi.Asgi',
  'wsgi.wsgi',
]);

function importedSymbol(unit: Unit, name: string) {
  const root = name.split('.')[0]!;
  const key = unit.imported.get(root);
  if (!key) return;
  const full = key + name.slice(root.length);
  if (full.startsWith('srijika_service.')) return full.slice('srijika_service.'.length);
}

export function pythonConnections(
  graph: PythonGraph,
  units: ReadonlyMap<string, Unit>,
  plan: BindingPlan | undefined,
  resources: readonly BackendResource[],
  gateways: ReadonlyMap<string, GatewayContract>,
) {
  const registration = plan?.registration;
  const actions = new Map<string, Action>();
  const linked = new Set<string>();
  const routes = new Map<string, string[]>();
  function binding(key: string, entry?: Binding) {
    if (!entry || linked.has(key)) return;
    linked.add(key);
    const unit = units.get(entry.file);
    const id = unit?.symbols.get(entry.symbol);
    if (!unit || !id) return;
    const definition = unit.definitions.find((d) => d.name === entry.symbol)!;
    graph.edge(key, id, 'Resolves named Python implementation', definition.location);
    return { id, definition };
  }
  binding('provider/authenticate', registration?.providers['authenticate']);
  for (const resource of resources) {
    for (const [name, op] of Object.entries(resource.operations)) {
      binding(resource.id + '/guard/' + op.policy, registration?.policies[op.policy]);
      const action = resource.id + '.' + name;
      const implementation = binding(
        resource.id + '/implementation/' + name,
        registration?.actions[action],
      );
      if (implementation) {
        const [call, row] = implementation.definition.parameters;
        actions.set(implementation.id, {
          id: action,
          resource,
          ...(call && { call }),
          ...(row && { row }),
        });
      }
    }
  }
  for (const route of plan?.routes ?? []) {
    if (route.access !== 'managed') continue;
    const key = route.method + ' ' + route.path;
    const values = routes.get(key) ?? [];
    values.push(route.canonical ? route.operation.replace('.', '/contract/') : routeId(route));
    routes.set(key, values);
  }
  let host = false;
  for (const unit of units.values()) {
    if (unit.syntax.diagnostics.length) continue;
    const { id: file, symbols } = unit;
    for (const { receiver, key, owner } of unit.accesses) {
      const id = symbols.get(owner);
      const action = id ? actions.get(id) : undefined;
      if (!id || !action || receiver !== action.row) continue;
      if (key.literal && Object.hasOwn(action.resource.fields, key.literal)) {
        graph.edge(
          id,
          action.resource.id + '/field/' + key.literal,
          'Reads or writes Python row field',
          key.at,
        );
      } else graph.uncertain(id, 'Unresolved Python field access', key.at);
    }
    for (const { owner, callee, at, args } of unit.calls) {
      const from = symbols.get(owner) ?? file;
      const local = symbols.get(callee);
      if (local) graph.edge(from, local, 'Calls local Python symbol', at);
      const imported = importedSymbol(unit, callee);
      if (imported && adapters.has(imported)) {
        if (!host) {
          host = true;
          graph.node({
            id: 'adapter/python',
            kind: 'shared',
            label: 'Python service adapter',
            location: at,
          });
          for (const ids of routes.values())
            for (const id of ids)
              graph.edge('adapter/python', id, 'Can dispatch managed contract', at);
        }
        graph.edge(from, 'adapter/python', 'Uses Python service adapter', at);
      }
      if (imported === 'Request' && routes.size) {
        const method = args[0]?.literal,
          path = args[1]?.literal;
        const key = path
          ?.split('?')[0]
          ?.replace(/\/[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}(?=\/|$)/gu, '/:id');
        const hits = method && key ? routes.get(method + ' ' + key) : undefined;
        if (hits?.length === 1) graph.edge(from, hits[0]!, 'Calls Python operation route', at);
        else graph.uncertain(from, 'Unresolved Python request', at);
      }
      const action = actions.get(from);
      if (
        action?.call &&
        (callee === action.call + '.gateways.call' || callee === action.call + '.gateways.acall')
      ) {
        const gateway = args[0]?.literal;
        if (gateway && gateways.get(gateway)?.operations.includes(action.id))
          graph.edge(from, 'gateway/' + gateway, 'Calls typed gateway', args[0]!.at);
        else graph.uncertain(from, 'Unresolved Python gateway call', args[0]?.at ?? at);
      }
      if (imported === 'gateway.serve' || imported === '_gateway_protocol.serve') {
        const name = args[1]?.literal;
        const contract = name ? gateways.get(name) : undefined;
        if (!contract || contract.mode !== 'native') {
          graph.uncertain(from, 'Unresolved Python worker contract', at);
          continue;
        }
        const handler = args[2]?.symbol;
        const worker = handler && symbols.get(handler);
        const target = 'gateway/' + name;
        graph.edge(target, worker || file, 'Starts Python worker', args[2]?.at ?? at);
        if (!worker) graph.uncertain(file, 'Unresolved Python worker handler', at);
        graph.edge(file, target, 'Implements gateway protocol', args[1]!.at);
        for (const operation of contract.operations) {
          const [resource, op] = operation.split('.');
          graph.edge(
            file,
            resource + '/operation/' + op,
            'May process data from this operation',
            args[1]!.at,
          );
        }
      }
    }
  }
}
