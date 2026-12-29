import { posix } from 'node:path';
import { state } from '../backend/modules/planner.js';
import { readCurrent } from '../backend/modules/files.js';
import { archiveDestination } from '../backend/modules/portable/archive/install.js';
import { present } from '../backend/modules/portable/archive/installed.js';
import {
  inspectPortableModuleReceipts,
  portableReceiptLimit,
} from '../backend/modules/portable/archive/inventory.js';
import { planPortableModules } from '../backend/modules/portable/plan.js';
import type { ResolvedProductPack } from '../product-packs/index.js';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';

export async function contents(fs: SrijikaProjectFileSystem, pack: ResolvedProductPack | null) {
  const files = new Map<string, string>();
  const destinations = [];
  for (const archive of pack?.archives ?? []) {
    const destination = await archiveDestination(fs.root, archive.path, { sha256: archive.sha256 });
    const { feature, record, prefix, target, managed, manifest, receipt, app } = destination;
    if (target !== pack!.target && app.kind === 'api')
      throw new Error('The selected runtime does not match this pack.');
    if (!managed && manifest.resources.length) throw new Error('A resource needs a managed API.');
    const bundled = state(await readCurrent(fs, prefix + 'srijika.modules.json'));
    if (
      Object.keys(bundled.files).some((path) =>
        [path, prefix + path].some((p) => p.toLowerCase().startsWith(feature.toLowerCase() + '/')),
      )
    )
      throw new Error('A bundled module owns this feature. Choose a different destination.');
    for (const [i, file] of manifest.files.entries()) files.set(file.path, archive.contents[i]!);
    files.set(record, JSON.stringify(receipt) + '\n');
    destinations.push(destination);
  }
  return { files, destinations };
}

export type Contents = Awaited<ReturnType<typeof contents>>;

export async function guardOwnership(
  fs: SrijikaProjectFileSystem,
  prior: Contents,
  next: Contents,
  selection: ResolvedProductPack,
  blockers: string[],
  restoring: boolean,
) {
  const existing = await inspectPortableModuleReceipts(fs.root);
  const replacing = new Set(prior.destinations.map((d) => d.record));
  const others = existing.filter((entry) => !replacing.has(entry.path));
  // Receipts are canonical JSON plus one newline. Count retained installations
  // and replacements once, against the same bound used by the next inspection.
  let remaining = portableReceiptLimit;
  for (const { feature, manifest, notices, integrity } of others)
    remaining -= Buffer.byteLength(JSON.stringify({ feature, manifest, notices, integrity })) + 1;
  for (const { record } of next.destinations)
    remaining -= Buffer.byteLength(next.files.get(record)!);
  if (remaining < 0)
    blockers.push('The resulting portable receipts exceed the 8 MiB inventory limit.');
  const replacingFeatures = new Set(prior.destinations.map((d) => d.feature));
  for (const { feature, record, manifest } of next.destinations) {
    if (
      others.some(
        (e) =>
          e.path === record ||
          e.feature.toLowerCase() === feature.toLowerCase() ||
          e.manifest.name === manifest.name,
      )
    )
      blockers.push('An independent installation owns ' + feature + '.');
    if (
      !restoring &&
      !replacingFeatures.has(feature) &&
      (await present(fs, feature)) &&
      (await fs.walkFiles([feature], { maximumFiles: 4096 })).length
    )
      blockers.push('The feature directory already contains local files: ' + feature + '.');
  }
  const changed = new Map(
    prior.destinations.map((d) => [
      d.manifest.name,
      next.destinations.find((item) => item.manifest.name === d.manifest.name)?.manifest.version,
    ]),
  );
  for (const item of others)
    for (const dep of item.manifest.dependencies)
      if (changed.has(dep.name) && changed.get(dep.name) !== dep.version)
        blockers.push(item.manifest.name + ' still requires ' + dep.name + '@' + dep.version + '.');
  const catalog = [...others.map((i) => i.manifest), ...next.destinations.map((d) => d.manifest)];
  if (catalog.length > 128) blockers.push('A project may have up to 128 portable modules.');
  if (next.destinations.length)
    blockers.push(
      ...planPortableModules(
        catalog,
        next.destinations.map((d) => d.manifest.name),
        selection.target,
        selection.bindings,
      ).diagnostics,
    );
  for (const file of next.files.keys()) {
    if (!prior.files.has(file)) await present(fs, file);
    if (posix.basename(file) === 'package.json')
      blockers.push('Package scripts cannot be installed as pack files.');
  }
}
