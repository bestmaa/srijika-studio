import { createHash } from 'node:crypto';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type SrijikaProjectFileSystem,
} from '../../../project-filesystem.js';
import {
  checkProjectedSources,
  sourceLimits,
  sourceFile,
  sourceFileLimit,
  sourceByteLimit,
  type SourceProjection,
} from './projection.js';
import { protectedModules } from '../activation/state.js';
import { modulePermissionIds } from '../features.js';
import { inspectInstalledModules } from '../lifecycle/inspection.js';
import { moduleSupport } from '../support.js';
import { acknowledge, verifiedConnection, withCurrentConnection } from './session.js';

export async function sourceRevision(fs: SrijikaProjectFileSystem, projection?: SourceProjection) {
  const inputs = await fs.walkFiles(['.'], {
    ...(await sourceLimits(fs, projection)),
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
    allowIgnoredDirectorySymlinks: true,
    acceptFile: sourceFile,
  });
  const hash = createHash('sha256');
  let remaining = sourceByteLimit;
  const sizes = new Map<string, number>();
  for (const { relativePath } of inputs) {
    const { data } = await fs.readBytes(relativePath, sourceFileLimit);
    // Keep the existing './' spelling in the revision hash, while matching project-relative writes.
    if (projection) sizes.set(relativePath.replace(/^\.\//u, ''), data.length);
    remaining -= data.length;
    if (remaining < 0) throw new Error('Connection source scan exceeds 32 MiB.');
    hash.update(JSON.stringify([relativePath, data.length])).update(data);
  }
  if (projection) checkProjectedSources(sizes, projection);
  return hash.digest('hex');
}

export async function syncProjectInventory(root: string) {
  const local = await verifiedConnection(root);
  const { fs, session } = local;
  const revision = await sourceRevision(fs);
  const { target, modules } = await inspectInstalledModules(fs.root, { app: 'api' });
  const enabledNames = new Set(modules.filter((m) => m.enabled).map((m) => m.name));
  const inventory = {
    target,
    revision,
    modules: modules.map(({ name, version, enabled, ejected, dependencies, consumers }) => {
      const actions: string[] = [];
      if (!ejected && !protectedModules.has(name)) {
        if (target === 'typescript') {
          if (enabled && !consumers.some((c) => enabledNames.has(c))) actions.push('disable');
          if (!enabled && dependencies.every((d) => enabledNames.has(d))) actions.push('enable');
        }
        if (!consumers.length) actions.push('remove');
        if (enabled) actions.push('eject');
      }
      return {
        name,
        version,
        enabled,
        ejected,
        dependencies,
        permissions: ejected ? [] : modulePermissionIds(name, target),
        actions,
      };
    }),
    installable: moduleSupport()
      .filter(
        (item) =>
          item.targets[target].kind !== 'unsupported' && !modules.some((m) => m.name === item.name),
      )
      .map((item) => item.name),
  };
  if (revision !== (await sourceRevision(fs))) throw new Error('Source changed during inventory.');
  await withCurrentConnection(local, () => acknowledge(session, 'sync', { inventory }));
  return inventory;
}
