import { digest, readCurrent } from '../files.js';
import { catalog } from '../catalog.js';
import type { ModuleDefinition } from '../definition.js';
import { moduleTarget, state } from '../planner.js';
import { nativeLifecycle } from '../support.js';
import { checkOwnership, inventory } from './ownership.js';

export async function readInstallation(
  root: string,
  options: { app?: string } = {},
  definitions: readonly ModuleDefinition[] = catalog,
) {
  const host = await moduleTarget(root, options);
  const { fs, app, prefix } = host;
  const target = host.selection?.target ?? 'typescript';
  const lock = prefix + 'srijika.modules.json';
  const current = await readCurrent(fs, lock);
  const data = state(current);
  if (current !== undefined && (data.target ?? 'typescript') !== target)
    throw new Error('Module lock target does not match the selected backend.');
  const modules = inventory(data, target, definitions);
  if (current !== undefined) {
    checkOwnership(data, target, prefix, host.dashboards, 'inspect', definitions);
    if ((await fs.inspectRegularFile(lock)).nlink !== 1)
      throw new Error('Module lock must not be hard-linked.');
  }
  const hashes: Record<string, string | null> = {};
  const files: { path: string; status: 'missing' | 'edited' | 'unchanged' }[] = [];
  for (const path of Object.keys(data.files).sort()) {
    const source = await readCurrent(fs, path);
    if (source !== undefined && (await fs.inspectRegularFile(path)).nlink !== 1)
      throw new Error('Tracked file must not be hard-linked: ' + path);
    const hash = source === undefined ? null : digest(source);
    hashes[path] = hash;
    files.push({
      path,
      status: hash === null ? 'missing' : hash === data.files[path] ? 'unchanged' : 'edited',
    });
  }
  const report = {
    app,
    target,
    modules,
    files,
    retained: [...(data.retained ?? [])],
    ...(target !== 'typescript' && { lifecycle: nativeLifecycle[target] }),
  };
  return { ...host, data, lock, current, report, hashes };
}

export async function inspectInstalledModules(root: string, options: { app?: string } = {}) {
  return (await readInstallation(root, options)).report;
}
