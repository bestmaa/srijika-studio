import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { bindingFile, bindingReport } from './binding-plan.js';
import type { BackendModel } from './model.js';
import type { RegisteredRoute } from './route-registry.js';
import {
  digest,
  sourceAt,
  type ImpactKind,
  type ImpactLocation,
  type ImpactPart,
} from './impact.js';
import { jsonLocations } from './impact-locations.js';
import { isCustomOperation } from './resource.js';

export function routeId(route: RegisteredRoute) {
  return 'route/registered/' + digest(route.method + ' ' + route.path).slice(0, 24);
}

export async function bindingImpact(
  fs: SrijikaProjectFileSystem,
  prefix: string,
  model: BackendModel,
  part: ImpactPart,
  hashes: string[],
) {
  const { target, registration, routes } = bindingReport(model);
  const file = prefix + bindingFile;
  const where = (await fs.isRegularFile(file))
    ? await jsonLocations(fs, file, hashes)
    : () => sourceAt(file);
  const files = new Map(
    part.nodes.filter((n) => n.id.startsWith('file/')).map((n) => [n.location.file, n.id]),
  );
  function node(
    id: string,
    kind: ImpactKind,
    label: string,
    location: ImpactLocation,
    resource?: string,
  ) {
    part.nodes.push({ id, kind, label, location, ...(resource && { resource }) });
  }
  function edge(from: string, to: string, reason: string, location: ImpactLocation) {
    part.edges.push({ from, to, reason, location });
  }
  function implementation(
    id: string,
    kind: ImpactKind,
    label: string,
    path: string,
    location: ImpactLocation,
    resource?: string,
  ) {
    node(id, kind, label, location, resource);
    const fileId = files.get(prefix + path);
    if (!fileId) node('uncertain/' + id, 'uncertain', 'Unresolved implementation', location);
    edge(
      id,
      fileId ?? 'uncertain/' + id,
      fileId ? 'Implemented by source' : 'No active source for binding',
      location,
    );
  }
  const auth = registration?.providers['authenticate'];
  if (auth)
    implementation(
      'provider/authenticate',
      'shared',
      auth.symbol,
      auth.file,
      where('targets', target, 'providers', 'authenticate', 'symbol'),
    );
  const policies = new Set<string>();
  for (const route of routes) {
    if (route.access !== 'managed' || !route.canonical) continue;
    const [resource, op] = route.operation.split('.') as [string, string];
    const action = resource + '/operation/' + op;
    const declaration = model.locations[action]!;
    const at = { ...declaration, file: prefix + declaration.file };
    const grant = resource + '/grant/' + op;
    const policy = resource + '/policy/' + route.policy;
    node(grant, 'grant', route.method + ' ' + route.path + ' access', at, resource);
    edge(action, grant, 'Checks route access', at);
    edge(grant, policy, 'Applies operation policy', at);
    if (auth) edge(grant, 'provider/authenticate', 'Resolves the current actor', at);
    const guard = registration?.policies[route.policy];
    if (guard && !policies.has(policy)) {
      policies.add(policy);
      const location = where('targets', target, 'policies', route.policy, 'symbol');
      const id = resource + '/guard/' + route.policy;
      implementation(id, 'shared', guard.symbol, guard.file, location, resource);
      edge(policy, id, 'Resolves named policy', location);
    }
    if (!isCustomOperation(op)) continue;
    const bound = registration?.actions[route.operation];
    const path = bound?.file ?? route.owner + '/' + op + '.action.ts';
    const id = resource + '/implementation/' + op;
    const location = bound ? where('targets', target, 'actions', route.operation, 'symbol') : at;
    implementation(id, 'logic', bound?.symbol ?? op, path, location, resource);
    edge(action, id, 'Runs custom action', location);
    const source = files.get(prefix + path);
    if (source)
      edge(source, resource + '/contract/' + op, 'Implements operation contract', location);
  }
  let index = 0;
  for (const route of routes) {
    if (route.access === 'managed' && route.canonical) continue;
    const at = where('routes', index++, 'path');
    const id = routeId(route);
    node(id, 'route', route.method + ' ' + route.path, at);
    if (route.access === 'external') {
      const owner = route.owner.slice('src/features/'.length);
      edge(id, owner, 'Externally handled route owned by feature', at);
      node('uncertain/' + id, 'uncertain', 'External handler', at);
      edge(id, 'uncertain/' + id, 'Declare the external implementation', at);
    } else {
      const [r, op] = route.operation.split('.');
      const grant = 'grant/' + id;
      node(grant, 'grant', route.method + ' ' + route.path + ' access', at);
      edge(id, grant, 'Checks alias access', at);
      edge(grant, r + '/grant/' + op, 'Requires canonical route access too', at);
      edge(id, r + '/operation/' + op, 'Forwards to managed operation', at);
    }
  }
}
