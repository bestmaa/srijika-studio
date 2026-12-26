import { createHash } from 'node:crypto';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type SrijikaProjectFileSystem,
} from '../../../project-filesystem.js';
import { protectedModules } from '../activation/state.js';
import { modulePermissionIds } from '../features.js';
import { inspectInstalledModules } from '../lifecycle/inspection.js';
import { moduleSupport } from '../support.js';
import { acknowledge, verifiedConnection, withCurrentConnection } from './session.js';

export async function sourceRevision(fs: SrijikaProjectFileSystem) {
  const inputs = await fs.walkFiles(['.'], {
    maximumFiles: 4096,
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
    allowIgnoredDirectorySymlinks: true,
    acceptFile: (name) =>
      /\.(?:[mc]?[jt]sx?|go|rs|py|sql|css|toml)$|^(?:srijika\..+\.json|package\.json|go\.mod)$/i.test(
        name,
      ),
  });
  const hash = createHash('sha256');
  let remaining = 32 * 1024 * 1024;
  for (const { relativePath } of inputs) {
    const { data } = await fs.readBytes(relativePath, 1024 * 1024);
    remaining -= data.length;
    if (remaining < 0) throw new Error('Connection source scan exceeds 32 MiB.');
    hash.update(JSON.stringify([relativePath, data.length])).update(data);
  }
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
