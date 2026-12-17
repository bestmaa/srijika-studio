import { implementationNames } from './binding-symbols.js';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendModel } from './model.js';
import { registeredRoutes, type RegisteredRoute } from './route-registry.js';
import { isCustomOperation } from './resource.js';

export const bindingFile = 'srijika.bindings.json';
const targets = ['typescript', 'rust', 'go', 'python'] as const;
export type BackendTarget = (typeof targets)[number];
export function backendTarget(value = 'typescript'): BackendTarget {
  const target = targets.find((t) => t === value);
  if (!target) throw new Error('Choose typescript, rust, go or python.');
  return target;
}
interface Reference {
  file: string;
  symbol: string;
}
type Entries = Record<string, Reference>;
interface Registration {
  actions: Entries;
  policies: Entries;
  providers: Entries;
}
export interface BindingPlan {
  target: BackendTarget;
  registration?: Registration;
  routes: RegisteredRoute[];
}
export interface BindingConfig extends Omit<BindingPlan, 'routes'> {
  routes: unknown;
}

function record(
  value: unknown,
  label: string,
  fields?: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected an object for ' + label + '.');
  const keys = Object.keys(value);
  if (
    keys.length > 512 ||
    keys.some(
      (key) =>
        ['__proto__', 'prototype', 'constructor'].includes(key) ||
        (fields && !fields.includes(key)),
    )
  )
    throw new Error('Invalid keys in ' + label + '.');
  return value as Record<string, unknown>;
}

const extensions = { typescript: 'ts', rust: 'rs', go: 'go', python: 'py' };
async function readRegistry(fs: SrijikaProjectFileSystem, target: BackendTarget, raw: unknown) {
  const input = record(raw, target, ['actions', 'policies', 'providers']);
  const registration: Registration = {
    actions: Object.create(null) as Entries,
    policies: Object.create(null) as Entries,
    providers: Object.create(null) as Entries,
  };
  const seen = new Map<string, Set<string>>();
  let bytes = 0;
  for (const group of ['actions', 'policies', 'providers'] as const) {
    const refs = record(input[group] === undefined ? {} : input[group], group);
    const symbols = new Map<string, string>();
    for (const [id, ref] of Object.entries(refs)) {
      const data = record(ref, id, ['file', 'symbol']);
      const file = data['file'],
        symbol = data['symbol'];
      if (
        typeof symbol !== 'string' ||
        !/^[a-zA-Z_][a-zA-Z_0-9]{0,127}$/u.test(symbol) ||
        ['__proto__', 'constructor', 'prototype'].includes(symbol)
      )
        throw new Error('Invalid symbol for ' + id + '.');
      if (
        typeof file !== 'string' ||
        !/^src\/(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(file) ||
        !file.endsWith('.' + extensions[target]) ||
        file.endsWith('.d.ts') ||
        file.includes('/node_modules/')
      )
        throw new Error('Invalid ' + target + ' source for ' + id + '.');
      const [feature, action] = id.split('.');
      const owned =
        group === 'actions'
          ? file.startsWith('src/features/' + feature + '/operations/' + action + '/')
          : target === 'typescript'
            ? /^src\/shared\/[^/]+\/index\.ts$/u.test(file)
            : /^src\/shared\/[^/]+\/[a-zA-Z0-9_-]+\.[a-z]+$/u.test(file);
      if (!owned) throw new Error('Source is outside the owner of ' + group + '.' + id + '.');
      if (target === 'typescript' && symbols.has(symbol) && symbols.get(symbol) !== file)
        throw new Error('Ambiguous callback ' + symbol + ' in ' + group + '. Use distinct names.');
      symbols.set(symbol, file);
      if (!seen.has(file)) {
        const text = await fs.readText(file, 256 * 1024);
        bytes += text.size;
        if (bytes > 16 * 1024 * 1024)
          throw new Error('Binding sources exceed the 16 MiB scan limit.');
        seen.set(file, implementationNames(target, file, text.source));
      }
      if (!seen.get(file)?.has(symbol))
        throw new Error('Missing implementation symbol ' + symbol + ' in ' + file + '.');
      registration[group][id] = { file, symbol };
    }
  }
  return registration;
}

export async function readBindingConfig(
  fs: SrijikaProjectFileSystem,
  target: BackendTarget = 'typescript',
): Promise<BindingConfig | undefined> {
  if (!(await fs.isRegularFile(bindingFile))) {
    if (target === 'typescript') return;
    throw new Error('Missing ' + target + ' target in ' + bindingFile + '.');
  }
  let raw: unknown;
  const { source } = await fs.readText(bindingFile, 256 * 1024);
  try {
    raw = JSON.parse(source);
  } catch {
    throw new Error('Expected valid JSON in ' + bindingFile + '.');
  }
  const manifest = record(raw, bindingFile, ['version', 'targets', 'routes']);
  if (manifest['version'] !== 1) throw new Error('Unsupported backend bindings version.');
  const routes = manifest['routes'];
  if (!Object.hasOwn(manifest, 'targets') && target === 'typescript') return { target, routes };
  const map = record(manifest['targets'], 'targets', targets);
  if (!Object.hasOwn(map, target))
    throw new Error('Missing ' + target + ' target in ' + bindingFile + '.');
  return { target, routes, registration: await readRegistry(fs, target, map[target]) };
}

export function planBindings(model: BackendModel, config: BindingConfig): BindingPlan {
  const { target, registration } = config;
  if (registration) {
    const expected = {
      actions: new Set<string>(),
      policies: new Set<string>(),
      providers: new Set(['authenticate']),
    };
    for (const resource of model.resources)
      for (const [key, op] of Object.entries(resource.operations)) {
        if (isCustomOperation(key)) expected.actions.add(resource.id + '.' + key);
        expected.policies.add(op.policy);
      }
    for (const group of ['actions', 'policies', 'providers'] as const) {
      for (const id of expected[group])
        if (!Object.hasOwn(registration[group], id))
          throw new Error('Missing ' + target + ' binding for ' + group + '.' + id + '.');
      for (const id of Object.keys(registration[group]))
        if (!expected[group].has(id)) throw new Error('Unknown ' + group + ' binding: ' + id + '.');
    }
  }
  return {
    target,
    ...(registration && { registration }),
    routes: registeredRoutes(model, config.routes),
  };
}

export function bindingReport(model: BackendModel): BindingPlan {
  return model.bindings ?? { target: 'typescript', routes: registeredRoutes(model, []) };
}
