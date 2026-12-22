export const choiceFile = 'srijika.backend.json';
export type WorkspaceTarget = 'typescript' | 'rust' | 'go' | 'python';
export interface WorkspaceChoice {
  version: 1;
  target: WorkspaceTarget;
  mode: 'architecture-only' | 'managed' | 'hybrid';
  adapter: 'starter' | 'custom' | 'none' | 'asgi' | 'wsgi' | 'fastapi';
  database: 'postgres' | 'sqlite' | 'pglite' | 'none';
  auth: 'builtin' | 'custom' | 'none';
  apps: string[];
  strict?: boolean;
}

const targets = ['typescript', 'rust', 'go', 'python'] as const;
const modes = ['managed', 'hybrid', 'architecture-only'] as const;
const adapters = ['starter', 'custom', 'none'] as const;
const pythonAdapters = [...adapters, 'asgi', 'wsgi', 'fastapi'] as const;
const forTarget = (target: WorkspaceTarget): readonly WorkspaceChoice['adapter'][] =>
  target === 'python' ? pythonAdapters : adapters;
const hosts = {
  python: ['ASGI starter', 'Custom host', 'Direct worker', 'ASGI', 'WSGI', 'FastAPI'],
  typescript: ['Hono', 'Node HTTP', 'Direct dispatch'],
  rust: ['Axum + Tokio', 'Custom router', 'Direct dispatch'],
  go: ['net/http', 'Custom net/http router', 'Direct dispatch'],
} as const;

function supported(
  target: WorkspaceTarget,
  mode: WorkspaceChoice['mode'],
  adapter: WorkspaceChoice['adapter'],
) {
  const standalone = mode === 'architecture-only';
  const web =
    !standalone &&
    (target === 'python'
      ? !['none', 'custom'].includes(adapter)
      : adapter === 'starter' || (adapter === 'custom' && target !== 'rust'));
  const admin = web && (target === 'python' || target === 'typescript' || adapter === 'starter');
  return {
    target,
    mode,
    adapter,
    host: standalone ? 'Project owned' : hosts[target][forTarget(target).indexOf(adapter)]!,
    database: standalone
      ? (['none'] as const)
      : target === 'typescript'
        ? (['pglite', 'postgres', 'sqlite'] as const)
        : target === 'python'
          ? (['sqlite', 'postgres'] as const)
          : (['postgres', 'sqlite'] as const),
    auth: standalone
      ? (['none'] as const)
      : admin || target === 'python'
        ? (['custom', 'builtin'] as const)
        : (['custom'] as const),
    apps: web,
    admin,
  };
}
export const workspaceProfiles = targets.flatMap((target) =>
  modes.flatMap((mode) =>
    forTarget(target)
      .filter((a) => mode !== 'architecture-only' || a === 'none')
      .map((adapter) => supported(target, mode, adapter)),
  ),
);

function select<T extends string>(input: unknown, choices: readonly T[], label: string): T {
  const item = choices.find((value) => input === value);
  if (!item) throw new Error('Choose ' + choices.join(' or ') + ' for ' + label + '.');
  return item;
}
const keys = ['version', 'target', 'mode', 'adapter', 'database', 'auth', 'apps'];
export function workspaceChoice(value: unknown, saved = false): WorkspaceChoice {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected a backend workspace configuration object.');
  const data = value as Record<string, unknown>;
  if (
    Object.keys(data).some((key) => !keys.includes(key) && key !== 'strict') ||
    ('strict' in data && typeof data['strict'] !== 'boolean') ||
    (saved && keys.some((key) => !Object.hasOwn(data, key))) ||
    ('version' in data && data['version'] !== 1)
  )
    throw new Error(
      'Expected an exact version 1 ' +
        choiceFile +
        ' with target, mode, adapter, database, auth and apps.',
    );
  const take = (key: string, fallback: unknown) => (data[key] === undefined ? fallback : data[key]);
  const target = select(take('target', 'typescript'), targets, '--target');
  const mode = select(take('mode', 'managed'), modes, '--mode');
  const architecture = mode === 'architecture-only';
  const adapter = select(
    take('adapter', architecture ? 'none' : 'starter'),
    forTarget(target),
    '--adapter',
  );
  if (architecture && adapter !== 'none')
    throw new Error('Architecture-only projects supply their own server. Choose --adapter none.');
  const p = supported(target, mode, adapter);
  const database = select(
    take('database', p.database[0]),
    p.database,
    '--database with ' + target + ' ' + mode,
  );
  const apps = take('apps', []);
  if (
    !Array.isArray(apps) ||
    apps.length > 127 ||
    apps.some(
      (a: unknown) =>
        typeof a !== 'string' ||
        a.length > 64 ||
        a === 'api' ||
        !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(a),
    ) ||
    new Set(apps).size !== apps.length
  )
    throw new Error('Use distinct dashboard names in kebab-case. The api name is reserved.');
  if (apps.length && !p.apps)
    throw new Error('Frontends need an HTTP host. Omit --apps or select an HTTP starter.');
  const admin = apps.includes('admin');
  if (admin && !p.admin)
    throw new Error('The generated admin needs the starter HTTP adapter for this target.');
  const auth = select(
    take('auth', admin ? 'builtin' : p.auth[0]),
    p.auth,
    '--auth with ' + target + ' ' + mode + ' ' + adapter,
  );
  if (auth === 'builtin' && !admin && target !== 'python')
    throw new Error('Include admin in --apps to use built-in admin access.');
  if (admin && target !== 'typescript' && auth !== 'builtin')
    throw new Error('The native admin needs --auth builtin. Omit admin for a custom provider.');
  return {
    version: 1,
    target,
    mode,
    adapter,
    database,
    auth,
    apps: apps as string[],
    ...(typeof data['strict'] === 'boolean' && { strict: data['strict'] }),
  };
}
