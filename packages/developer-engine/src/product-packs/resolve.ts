import { posix } from 'node:path';
import { Value } from '@sinclair/typebox/value';
import { backendTarget, type BackendTarget } from '../backend/binding-plan.js';
import { binding } from '../backend/modules/portable/manifest.js';
import { readArchive } from '../backend/modules/portable/archive/pack.js';
import { portable } from '../backend/modules/portable/feature/scope.js';
import { planPortableModules } from '../backend/modules/portable/plan.js';
import { sameFileIdentity, SrijikaProjectFileSystem } from '../project-filesystem.js';
import {
  parseProductPackJson,
  productPackDigest,
  manifestLimit,
  type ProductPackManifest,
} from './manifest.js';

export interface ProductPackOptions {
  target?: BackendTarget;
  bindings?: readonly string[];
  sha256?: string;
}

export type ProductPackArchive = Awaited<ReturnType<typeof readArchive>> & { path: string };

export function archivePath(path: string, digest: string) {
  const file = posix.join(posix.dirname(path), digest + '.sjm');
  if (!portable(file)) throw new Error('Choose a shorter pack directory.');
  return file;
}

export function checkPath(path: string) {
  if (typeof path !== 'string' || !portable(path) || !path.endsWith('.json'))
    throw new Error('Choose a portable project-relative pack JSON file.');
}

export async function readPack(fs: SrijikaProjectFileSystem, path: string) {
  checkPath(path);
  if ((await fs.inspectRegularFile(path)).nlink !== 1)
    throw new Error('Use an unlinked pack manifest.');
  const { data } = await fs.readBytes(path, manifestLimit);
  return parseProductPackJson(
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data),
  );
}

export function selection(manifest: ProductPackManifest, options: ProductPackOptions) {
  const digest = productPackDigest(manifest);
  if (options.sha256 !== undefined && options.sha256 !== digest)
    throw new Error('The trusted pack digest does not match.');
  const reference = manifest.blueprint;
  const target = backendTarget(options.target ?? reference?.target);
  const available = options.bindings ?? [];
  if (
    !Array.isArray(available) ||
    available.length > 5 ||
    new Set(available).size !== available.length ||
    available.some((name) => !Value.Check(binding, name))
  )
    throw new Error('Choose distinct portable bindings.');
  const bindings = [...(options.bindings ?? [])].sort();
  if (
    reference &&
    (reference.target !== target || reference.bindings.some((name) => !bindings.includes(name)))
  )
    throw new Error('The pack blueprint requires a compatible target and bindings.');
  return { manifest, digest, target, bindings };
}

export function collector(selected: ReturnType<typeof selection>) {
  const { manifest, target, bindings } = selected;
  const byName = new Map<string, ProductPackArchive>();
  const features = new Set<string>();
  let archiveBytes = 64 * 1024 * 1024,
    contentBytes = 32 * 1024 * 1024,
    fileCount = 4096;
  async function add(
    fs: SrijikaProjectFileSystem,
    path: string,
    pin: ProductPackManifest['modules'][number],
    destination = path,
  ) {
    const before = await fs.inspectRegularFile(path);
    archiveBytes -= before.size;
    if (archiveBytes < 0) throw new Error('Product pack exceeds 64 MiB of archives.');
    const archive = await readArchive(fs, path);
    if (!sameFileIdentity(before, await fs.inspectRegularFile(path)))
      throw new Error('Pack archive changed while reading.');
    const { manifest: module, feature } = archive.receipt;
    if (archive.sha256 !== pin.digest || module.name !== pin.name || module.version !== pin.version)
      throw new Error('Archive identity or digest mismatch for ' + pin.name + '.');
    fileCount -= archive.contents.length + 1;
    contentBytes -= Buffer.byteLength(JSON.stringify(archive.receipt)) + 1;
    for (const source of archive.contents) contentBytes -= Buffer.byteLength(source);
    if (fileCount < 0 || contentBytes < 0)
      throw new Error('Product pack exceeds the 4096 file or 32 MiB review limit.');
    const owner = feature.toLowerCase();
    for (const prior of features)
      if (prior === owner || prior.startsWith(owner + '/') || owner.startsWith(prior + '/'))
        throw new Error('Overlapping product pack feature ownership.');
    features.add(owner);
    byName.set(pin.name, { path: destination, ...archive });
  }
  function finish() {
    const catalog = Array.from(byName.values(), (archive) => archive.receipt.manifest);
    const roots = (manifest.blueprint?.modules ?? manifest.modules).map((item) => item.name);
    const plan = planPortableModules(
      catalog,
      roots,
      target,
      manifest.blueprint?.bindings ?? bindings,
    );
    if (!plan.ok) throw new Error(plan.diagnostics.join(' '));
    if (plan.modules.length !== manifest.modules.length)
      throw new Error('Pin exactly the pack dependency closure, without unreferenced archives.');
    const order = plan.modules;
    return { ...selected, archives: order.map((name) => byName.get(name)!), order };
  }
  return { add, finish };
}

export async function resolveProductPack(
  root: string,
  path: string,
  options: ProductPackOptions = {},
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const manifest = await readPack(fs, path);
  const pack = collector(selection(manifest, options));
  for (const pin of manifest.modules) await pack.add(fs, archivePath(path, pin.digest), pin);
  return pack.finish();
}
export type ResolvedProductPack = Awaited<ReturnType<typeof resolveProductPack>>;
