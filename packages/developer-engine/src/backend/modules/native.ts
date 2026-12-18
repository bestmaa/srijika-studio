import { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import { inspectBackend, compileBackend } from '../compiler.js';
import { identityTables } from '../workspace-starter.js';
import type { ModuleDefinition } from './definition.js';
import { digest, readCurrent } from './files.js';
import { moduleProviders, type Providers } from './module-providers.js';
import { pythonIdentityHost, pythonRegistration } from './python-project.js';
import { requirements, templates, type Native } from './support.js';

export async function identityRuntime(fs: SrijikaProjectFileSystem, target: Native) {
  if (target === 'python') return [];
  const checks: [string, RegExp][] =
    target === 'go'
      ? [
          [
            'runtime/go-identity/go.mod',
            /^module\s+github\.com\/bestmaa\/srijika-studio\/packages\/go-identity\s*$/mu,
          ],
          ['runtime/go-identity/handle.go', /^func\s+\(\w+\s+\*Local\)\s+Handle\(/mu],
          ['runtime/go-identity/team.go', /GET audit\/list/u],
        ]
      : [
          ['crates/backend-identity/Cargo.toml', /^name\s*=\s*"srijika-identity"\s*$/mu],
          ['crates/backend-identity/src/lib.rs', /^pub use local::Local;/mu],
          ['crates/backend-identity/src/team.rs', /^mod audit;/mu],
        ];
  return Promise.all(
    checks.map(async ([path, pattern]) => {
      const source = await readCurrent(fs, path);
      if (!source || !pattern.test(source))
        throw new Error('Missing built-in identity runtime for ' + target + ' in ' + path + '.');
      return digest(source);
    }),
  );
}

export async function nativeBindings(api: string, target: Native, items: ModuleDefinition[]) {
  const required = requirements(items, target);
  const fs = await SrijikaProjectFileSystem.open(api);
  const providers = await moduleProviders(
    fs,
    target,
    required,
    items.map((i) => i.name),
  );
  const sources = target === 'python' ? await pythonIdentityHost(fs) : await nativeHost(fs, target);
  const current = await inspectBackend(api, target);
  if (!current.model)
    throw new Error(
      'Resolve backend diagnostics before installing modules: ' + current.diagnostics[0]?.message,
    );
  const declarations = Object.entries(identityTables()).map(([path, source]) => ({ path, source }));
  const expected = compileBackend(declarations).model!;
  const hashes: Record<string, string> = {};
  const missing =
    target === 'python' &&
    expected.resources.every(
      (resource) => !current.model!.resources.some((r) => r.id === resource.id),
    );
  if (missing)
    return { providers, hashes, host: sources.map(digest), initialize: identityTables() };
  for (const resource of expected.resources) {
    const found = current.model.resources.find((r) => r.file === resource.file);
    if (!found || JSON.stringify(found) !== JSON.stringify(resource))
      throw new Error('Incompatible built-in identity table: ' + resource.id + '.');
    hashes[resource.file] = digest((await fs.readText(resource.file, 256 * 1024)).source);
  }
  return { providers, hashes, host: sources.map(digest), initialize: undefined };
}

async function nativeHost(fs: SrijikaProjectFileSystem, target: 'go' | 'rust') {
  const runtime = target === 'go' ? 'go.mod' : 'Cargo.toml';
  const host = target === 'go' ? 'cmd/orders/module.go' : 'src/app.rs';
  const sources = await Promise.all([runtime, host].map((path) => readCurrent(fs, path)));
  if (
    !sources[0] ||
    !sources[1]?.includes('/api/_modules/') ||
    !sources[1].includes(target === 'go' ? '.Handle(' : '.handle(')
  )
    throw new Error('Missing ' + target + ' starter identity host.');
  return [sources[0], sources[1]];
}

export async function nativeSources(
  fs: SrijikaProjectFileSystem,
  prefix: string,
  target: Native,
  names: string[],
  add: (path: string, source: string) => Promise<void>,
  tracked: Record<string, string>,
  providers: Providers,
) {
  const active: string[] = [];
  for (const name of names) {
    const files = templates[target][name];
    if (!files) continue;
    const dir = name.replaceAll('-', '_');
    active.push(dir);
    for (const [file, source] of Object.entries(files))
      await add('src/shared/modules/' + dir + '/' + file, source);
  }
  if (!active.length) return { registration: null };
  if (target === 'python') return pythonRegistration(fs, prefix, active, providers, add);
  const registration =
    'Call the private operations from your authenticated host. Regenerate with --generator ' +
    target +
    '-postgres after schema changes.';
  if (target === 'go') return { registration };
  await add(
    'src/shared/modules/mod.rs',
    active
      .sort()
      .map((name) => 'pub mod ' + name + ';\n')
      .join(''),
  );
  for (const alias of [
    'src/shared/modules.rs',
    ...active.map((dir) => 'src/shared/modules/' + dir + '.rs'),
  ]) {
    if (await fs.isRegularFile(prefix + alias))
      throw new Error('Resolve the Rust module conflict in ' + alias + ' before installing.');
  }
  const files: Record<string, string> = {
    'src/lib.rs': '#![forbid(unsafe_code)]\npub mod shared;\npub use shared::modules;\n',
    'src/shared/mod.rs': 'pub mod modules;\n',
  };
  const alternate = await readCurrent(fs, prefix + 'src/shared.rs');
  const custom: Record<string, string> = {};
  if (alternate !== undefined) {
    if (await fs.isRegularFile(prefix + 'src/shared/mod.rs'))
      throw new Error(
        'Resolve the Rust module conflict between src/shared.rs and src/shared/mod.rs.',
      );
    custom['src/shared.rs'] = alternate;
  }
  for (const file of Object.keys(files)) {
    const current = await readCurrent(fs, prefix + file);
    if (current !== undefined && !tracked[prefix + file]) custom[file] = current;
  }
  const manual = Object.keys(custom).length > 0;
  for (const [file, contents] of Object.entries(files))
    if (!manual || tracked[prefix + file]) await add(file, contents);
  return {
    registration: manual
      ? 'Expose shared/modules/mod.rs through your existing shared module and library. ' +
        registration
      : registration,
    ...(manual && { entryHash: digest(JSON.stringify(custom)) }),
  };
}
