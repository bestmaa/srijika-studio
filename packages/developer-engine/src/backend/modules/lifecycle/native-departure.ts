import { databaseDriver } from '../../database.js';
import { readMigrations } from '../../migrations.js';
import { catalog } from '../catalog.js';
import { orderModules } from '../definition.js';
import { digest, readCurrent, type ModuleChange } from '../files.js';
import {
  identityRuntime,
  nativeBindings,
  nativeEjectedEntries,
  nativeIndex,
  nativeRegistration,
  rustEntries,
} from '../native.js';
import { capability, nativeLifecycle, type Native } from '../support.js';
import type { readInstallation } from './inspection.js';
import { nativeReferences } from './native-references.js';

type Snapshot = Awaited<ReturnType<typeof readInstallation>>;

export function nativeShared(data: Snapshot['data'], prefix: string, target: Native) {
  const base = prefix + 'src/shared/modules/';
  const files =
    target === 'rust'
      ? [base + nativeIndex.rust, ...Object.keys(rustEntries).map((path) => prefix + path)]
      : target === 'python'
        ? [base + nativeIndex.python, base + '_access.py', base + 'providers.py']
        : [];
  return files.filter((path) => Object.hasOwn(data.files, path));
}

export async function nativeDeparture(
  snapshot: Snapshot,
  target: Native,
  name: string,
  action: 'remove' | 'eject',
  exclusive: string[],
) {
  const { fs, prefix, api, data, hashes } = snapshot;
  const blockers: string[] = [];
  const changes: ModuleChange[] = [];
  const index = nativeIndex[target];
  const path = index && prefix + 'src/shared/modules/' + index;
  const registration = { managed: false, path };
  const operation = { blockers, changes, registration, revision: null as string | null };
  try {
    if (!nativeLifecycle[target][action])
      throw new Error('Unsupported ' + target + ' module ' + action + '.');
    const items = orderModules(Object.keys(data.modules), catalog);
    const bindings = await nativeBindings(api, target, items);
    if (bindings.initialize) throw new Error('Restore the built-in identity declarations.');
    const [identity, migrations, driver, manifest, ejected] = await Promise.all([
      identityRuntime(fs, target),
      readMigrations(api),
      databaseDriver(api),
      readCurrent(fs, prefix + 'srijika.module-providers.json'),
      Promise.all((data.ejected ?? []).map((id) => nativeEjectedEntries(fs, prefix, target, id))),
    ]);
    const active = items.filter((item) => capability(item.name, target).kind === 'operations');
    async function sources(names: string[], providers: typeof bindings.providers) {
      const result: Record<string, string> = {};
      const host = await nativeRegistration(
        fs,
        prefix,
        target,
        names.map((id) => id.replaceAll('-', '_')),
        (file, source) => {
          result[prefix + file] = source;
        },
        data.files,
        providers,
      );
      return { result, host };
    }
    const before = await sources(
      active.map((item) => item.name),
      bindings.providers,
    );
    for (const file of nativeShared(data, prefix, target)) {
      if (before.result[file] === undefined || digest(before.result[file]) !== data.files[file])
        blockers.push('Review native registration or provider bindings in ' + file + '.');
    }
    for (const file of Object.keys(before.result)) {
      if (!Object.hasOwn(data.files, file) || hashes[file] !== data.files[file])
        blockers.push('Review native registration in ' + file + '.');
    }
    registration.managed =
      !!path && hashes[path] === data.files[path] && !!hashes[path] && !before.host.entryHash;
    let references: string | undefined;
    if (action === 'remove') {
      if (target === 'rust' && before.host.entryHash)
        blockers.push('Review custom Rust library or shared module registration before removal.');
      const remaining = items.filter((item) => item.name !== name);
      const remainingBindings = await nativeBindings(api, target, remaining);
      const after = await sources(
        active.filter((item) => item.name !== name).map((item) => item.name),
        remainingBindings.providers,
      );
      for (const [file, source] of Object.entries(before.result)) {
        if (source === after.result[file]) continue;
        const current = data.files[file];
        if (current === undefined) {
          blockers.push('Review unowned native registration in ' + file + '.');
          continue;
        }
        const next = after.result[file];
        changes.push(
          next === undefined
            ? { path: file, status: 'remove', current }
            : { path: file, status: 'update', source: next, current, edited: false },
        );
      }
      const scan = await nativeReferences(
        fs,
        target,
        prefix,
        name,
        exclusive,
        Object.keys(before.result),
        changes.some((file) => file.path.endsWith('/providers.py')),
      );
      references = scan.revision;
      for (const file of scan.affected)
        blockers.push('Review native caller or unresolved reference in ' + file);
    }
    operation.revision = digest(
      JSON.stringify([
        bindings,
        before.host,
        identity,
        migrations.map((m) => [m.id, m.checksum, m.sqlite?.checksum]),
        driver,
        manifest && digest(manifest),
        references,
        ejected,
      ]),
    );
  } catch (error) {
    if (error instanceof SyntaxError)
      blockers.push('Review invalid JSON in native configuration or migration history.');
    else
      blockers.push(error instanceof Error ? error.message : 'Review native module installation.');
  }
  return operation;
}
