import type { TomlTableWithoutBigInt as Table } from 'smol-toml';
import { parseRust, type RustItem, type RustRef, type RustSyntax } from './rust-syntax.js';

export function generatedModule(item: RustItem) {
  return (
    !item.inactive &&
    item.scope.length === 0 &&
    item.kind === 'module' &&
    item.visibility === 'public' &&
    item.name === 'generated' &&
    item.path === '../.srijika/generated/backend/rust-postgres/mod.rs'
  );
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export interface RustStarter {
  entry: string;
  gateways: boolean;
  hooks: Set<string>;
}

export function runtimePath(name: string, value: unknown, gateways = false) {
  const part = /^srijika-(storage|identity|operations|sqlite|gateways)$/u.exec(name)?.[1];
  return (
    !!part &&
    (gateways ? part !== 'sqlite' && part !== 'identity' : part !== 'gateways') &&
    object(value) &&
    Object.keys(value).length === 1 &&
    value['path'] === '../../crates/backend-' + part
  );
}

// A generated API is a standalone Cargo package. Its pinned support crates belong
// to the parent workspace. Never open them from a scan rooted at apps/api.
export async function starterEntry(
  manifest: Table,
  read: (path: string) => Promise<string | undefined>,
) {
  const pkg = manifest['package'],
    deps = manifest['dependencies'];
  if (
    !object(pkg) ||
    (pkg['name'] !== 'srijika-orders' && pkg['name'] !== 'srijika-quote') ||
    pkg['edition'] !== '2024' ||
    pkg['publish'] !== false ||
    !object(manifest['workspace']) ||
    !object(deps) ||
    !runtimePath('srijika-storage', deps['srijika-storage']) ||
    !runtimePath('srijika-operations', deps['srijika-operations'])
  )
    return;
  const [db, bindings] = await Promise.all([
    read('srijika.database.json'),
    read('srijika.bindings.json'),
  ]);
  if (!bindings) return;
  const config: unknown = db === undefined ? { version: 1, driver: 'postgres' } : JSON.parse(db),
    declaration: unknown = JSON.parse(bindings);
  if (
    !object(config) ||
    config['version'] !== 1 ||
    (config['driver'] !== 'sqlite' && config['driver'] !== 'postgres') ||
    !object(declaration) ||
    declaration['version'] !== 1 ||
    !object(declaration['targets']) ||
    !object(declaration['targets']['rust']) ||
    !object(declaration['targets']['rust']['providers']) ||
    !object(declaration['targets']['rust']['policies'])
  )
    return;
  const rust = declaration['targets']['rust'];
  const gateways = pkg['name'] === 'srijika-quote';
  // The bundled PostgreSQL examples predate the optional database file.
  if (db === undefined || gateways) {
    const actions = rust['actions'];
    const action = gateways ? 'quote' : 'cancel';
    const target = object(actions) ? actions['orders.' + action] : undefined;
    const file =
      'src/features/orders/operations/' + action + '/' + (gateways ? 'quote' : 'mod') + '.rs';
    const implementation = gateways ? 'srijika-gateways' : 'srijika-identity';
    if (
      !runtimePath(implementation, deps[implementation], gateways) ||
      !object(target) ||
      target['file'] !== file ||
      target['symbol'] !== action ||
      deps['srijika-sqlite'] !== undefined
    )
      return;
  }
  const hooks = new Set<string>();
  for (const group of [rust['actions'], rust['policies'], rust['providers']]) {
    if (object(group))
      for (const hook of Object.values(group)) {
        if (object(hook) && typeof hook['file'] === 'string') hooks.add(hook['file']);
      }
  }
  for (const path of ['src/main.rs', 'src/lib.rs']) {
    const source = await read(path);
    if (source && parseRust({ path, source }, new Set()).items.some(generatedModule))
      return { entry: path, gateways, hooks };
  }
}

// Only the starter's known external derivations and invocations. Explicit
// dependencies, shadowed macros and handwritten expansion sites still win.
export function starterMacro(ref: RustRef, tree: RustSyntax, source: string, starter: RustStarter) {
  if (ref.kind !== 'macro' || ref.scope.length) return false;
  const { file } = ref.location;
  const name = ref.segments.join('::');
  const text = source.slice(ref.location.start, ref.location.end);
  if (
    starter.gateways &&
    name === 'serde_json::json' &&
    (file === 'src/config.rs' || file === 'src/features/orders/operations/quote/shipping.rs')
  )
    return true;
  if (file === 'src/main.rs') return text === '#[tokio::main]';
  if (file === 'src/http/panel/tests/paths.rs') return text === '#[tokio::test]';
  if (file === 'src/http/panel/config.rs')
    return text === '#[derive(serde::Deserialize)]' || text === '#[serde(deny_unknown_fields)]';
  if (
    ![
      'src/direct/dispatch.rs',
      'src/http/probe.rs',
      'src/http/trace.rs',
      'src/http/panel/tests/config.rs',
      'src/readiness/history/tests.rs',
    ].includes(file)
  )
    return false;
  return (
    name === 'json' &&
    tree.references.some(
      (item) =>
        item.kind === 'use' &&
        !item.scope.length &&
        !item.alias &&
        item.segments.join('::') === 'serde_json::json',
    )
  );
}
