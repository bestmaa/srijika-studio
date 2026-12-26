import { catalog } from './catalog.js';
import type { ModuleDefinition } from './definition.js';
import type { BackendTarget } from '../binding-plan.js';
import { pythonModules } from './native-python.js';
import { goModules } from './native-go.js';
import { rustModules } from './native-rust.js';

export type Native = Exclude<BackendTarget, 'typescript'>;
export type Binding = 'files' | 'delivery' | 'cache' | 'queue';
export const nativeLifecycle = {
  go: { remove: true, eject: true, enable: false, disable: false },
  rust: { remove: true, eject: true, enable: false, disable: false },
  python: { remove: true, eject: true, enable: false, disable: false },
} as const;

const builtin = new Set(['auth', 'roles', 'audit']);
export const templates = { go: goModules, rust: rustModules, python: pythonModules };

export function capability(name: string, target: BackendTarget) {
  if (target === 'typescript') return { kind: 'routes', requires: [] } as const;
  if (builtin.has(name)) return { kind: 'builtin', requires: ['builtin'] } as const;
  if (!Object.hasOwn(templates[target], name))
    return { kind: 'unsupported', requires: [] } as const;
  const binding: Binding | undefined =
    name === 'file-upload' ? 'files' : name === 'notifications' ? 'delivery' : undefined;
  return {
    kind: 'operations',
    requires: binding ? (['builtin', binding] as const) : (['builtin'] as const),
  } as const;
}

export function moduleSupport() {
  return catalog.map(({ name, version, depends, page }) => ({
    name,
    version,
    depends: [...depends],
    targets: {
      typescript: { ...capability(name, 'typescript'), ui: !!page },
      go: { ...capability(name, 'go'), ui: false },
      rust: { ...capability(name, 'rust'), ui: false },
      python: {
        ...capability(name, 'python'),
        ui: false,
        optional: name === 'settings' ? ['cache'] : name === 'notifications' ? ['queue'] : [],
      },
    },
  }));
}

export function requirements(items: readonly ModuleDefinition[], target: Native) {
  const required = new Set<Binding>();
  for (const { name } of items) {
    const entry = capability(name, target);
    if (entry.kind === 'unsupported')
      throw new Error('Unsupported ' + target + ' module: ' + name + '.');
    for (const key of entry.requires) if (key !== 'builtin') required.add(key);
  }
  return required;
}
