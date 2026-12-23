import type { BackendModel, BackendOperation } from './model.js';
import { isCustomOperation } from './resource.js';

interface Route {
  method: BackendOperation['method'];
  path: string;
  owner: string;
  preserveTrailingSlash?: true;
}

interface ManagedRoute extends Route {
  access: 'managed';
  operation: string;
  policy: string;
  canonical: boolean;
}

export type RegisteredRoute = ManagedRoute | (Route & { access: 'external' });

function isMethod(value: unknown): value is Route['method'] {
  return value === 'GET' || value === 'POST' || value === 'PATCH' || value === 'DELETE';
}

function segments(route: RegisteredRoute) {
  const { path, method, access } = route;
  if (!isMethod(method) || typeof path !== 'string' || !path.startsWith('/'))
    throw new Error('Invalid route method or path.');
  const parts = path.slice(1, route.preserveTrailingSlash ? -1 : undefined).split('/');
  const [first, second] = parts;
  if (
    first === 'admin' ||
    first === ':id' ||
    (first === 'api' && (second === '_admin' || second === '_modules' || second === ':id'))
  )
    throw new Error('Reserved route. Do not overlap administration or module paths.');
  if (access === 'managed' && (first !== 'api' || !second))
    throw new Error('Managed routes must begin with /api/ and a literal segment.');
  if (parts.some((part) => part !== ':id' && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(part)))
    throw new Error('Invalid route segment. Use literal segments or :id.');
  if (parts.indexOf(':id') !== parts.lastIndexOf(':id'))
    throw new Error('A route may contain at most one :id segment.');
  return parts;
}

function checkOverlap(index: Map<string, string[][]>, route: RegisteredRoute) {
  const parts = segments(route);
  // The first segment, and the resource segment under /api, cannot be parameters.
  const root = parts[0] === 'api' ? parts.slice(0, 2).join('/') : parts[0];
  const key =
    route.method + ' ' + root + ' ' + parts.length + (route.preserveTrailingSlash ? '/' : '');
  const peers = index.get(key) ?? [];
  for (const other of peers) {
    if (other.every((part, i) => part === parts[i] || part === ':id' || parts[i] === ':id'))
      throw new Error('Duplicate or overlapping route ' + route.method + ' ' + route.path + '.');
  }
  peers.push(parts);
  index.set(key, peers);
}

function entry(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Reflect.ownKeys(value).length === (Object.hasOwn(value, 'preserveTrailingSlash') ? 5 : 4) &&
    Object.values(Object.getOwnPropertyDescriptors(value)).every(
      (d) => d.enumerable && 'value' in d,
    )
  );
}

function registration(
  value: unknown,
  owners: Set<string>,
  operations: Map<string, ManagedRoute>,
): RegisteredRoute {
  if (!entry(value) || !['access', 'method', 'path'].every((key) => Object.hasOwn(value, key)))
    throw new Error('Expected a route with access, method, path and either operation or owner.');
  const { access, method, path } = value;
  if (!isMethod(method) || typeof path !== 'string')
    throw new Error('Invalid route method or path.');
  const slash = Object.hasOwn(value, 'preserveTrailingSlash');
  if (slash !== path.endsWith('/') || (slash && value['preserveTrailingSlash'] !== true))
    throw new Error('Use preserveTrailingSlash: true only with a path ending in a single slash.');
  const option = slash ? { preserveTrailingSlash: true as const } : {};
  if (access === 'external') {
    const owner = value['owner'];
    if (!Object.hasOwn(value, 'owner') || typeof owner !== 'string' || !owners.has(owner))
      throw new Error('Unknown route owner. Specify a resource ID.');
    return { access, method, path, owner: 'src/features/' + owner, ...option };
  }
  if (access !== 'managed') throw new Error('Expected managed or external route access.');
  const operation = value['operation'];
  const target =
    Object.hasOwn(value, 'operation') && typeof operation === 'string' && operations.get(operation);
  if (!target) throw new Error('Unknown route operation. Specify a resource and operation.');
  if (
    method !== target.method ||
    path.split('/').includes(':id') !== target.path.split('/').includes(':id')
  )
    throw new Error('A managed alias must match the operation method and :id requirement.');
  return { ...target, path, canonical: false, ...option };
}

export function registeredRoutes(model: BackendModel, input: unknown = []): RegisteredRoute[] {
  if (!Array.isArray(input) || input.length > 256)
    throw new Error('Expected an array of up to 256 additional routes.');
  const owners = new Set<string>();
  const operations = new Map<string, ManagedRoute>();
  const index = new Map<string, string[][]>();
  const routes: RegisteredRoute[] = [];
  function register(route: RegisteredRoute) {
    checkOverlap(index, route);
    routes.push(route);
  }
  for (const { id, operations: declarations } of model.resources) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,62}$/u.test(id))
      throw new Error('Invalid route owner.');
    if (owners.has(id)) throw new Error('Duplicate route owner ' + id + '.');
    owners.add(id);
    for (const [name, { method, path, policy }] of Object.entries(declarations)) {
      if (!/^[a-z][a-z0-9-]*$/u.test(name)) throw new Error('Invalid route operation.');
      if (typeof policy !== 'string' || !/^[a-z][a-z0-9-]*$/u.test(policy))
        throw new Error('Expected a named route policy.');
      const operation = id + '.' + name;
      const owner = 'src/features/' + id + (isCustomOperation(name) ? '/operations/' + name : '');
      const route: ManagedRoute = {
        access: 'managed',
        method,
        path,
        operation,
        owner,
        policy,
        canonical: true,
      };
      register(route);
      operations.set(operation, route);
    }
  }
  for (const value of input) register(registration(value, owners, operations));
  return routes;
}
