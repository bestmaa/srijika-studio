import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { digest } from '../backend/modules/files.js';
import { inspectPortableModuleReceipts } from '../backend/modules/portable/archive/inventory.js';
import { readArchive } from '../backend/modules/portable/archive/pack.js';
import { disclosurePolicy } from '../disclosure.js';
import { packLock } from '../pack-lifecycle/state.js';
import {
  parseProductPack,
  parseUniqueJson,
  productPackDigest,
  manifestLimit,
} from '../product-packs/manifest.js';
import { archivePath, checkPath, readPack } from '../product-packs/resolve.js';
import { SrijikaProjectFileSystem as FS } from '../project-filesystem.js';

export const closed = { additionalProperties: false };
export const sha = Type.String({ pattern: '^[a-f0-9]{64}$' });
const identity = { name: Type.String(), version: Type.String() };
const requirement = Type.Union([Type.Literal('architecture'), Type.Literal('tests')]);
const definition = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    pack: Type.Object(identity, closed),
    modules: Type.Array(
      Type.Object(
        {
          ...identity,
          digest: sha,
          checks: Type.Array(requirement, { minItems: 1, maxItems: 2, uniqueItems: true }),
        },
        closed,
      ),
      { minItems: 1, maxItems: 128 },
    ),
  },
  closed,
);

export async function guardInput(fs: FS, path: string) {
  checkPath(path);
  if ((await fs.inspectRegularFile(path)).nlink !== 1)
    throw new Error('Guard inputs must be single regular files.');
  const { data } = await fs.readBytes(path, manifestLimit);
  return {
    sha256: digest(data),
    value: parseUniqueJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)),
  };
}

export async function inspectGuardPack(root: string, path: string, expected?: string) {
  const fs = await FS.open(root);
  const privacy = await disclosurePolicy(root);
  if (!privacy.allowsPath(path)) throw new Error('Guard policy path withheld.');
  const { sha256, value } = await guardInput(fs, path);
  if (expected !== undefined && expected !== sha256)
    throw new Error('Guard pack checksum mismatch. Review the new file before approval.');
  if (!Value.Check(definition, value))
    throw new Error('Invalid Guard pack. Only exact pins and named checks are allowed.');
  const manifest = parseProductPack({
    schemaVersion: 1,
    ...value.pack,
    modules: value.modules.map(({ name, version, digest }) => ({ name, version, digest })),
  });
  if (!privacy.allowsText(JSON.stringify(value))) throw new Error('Guard pack metadata withheld.');
  return { sha256, manifest, requirements: value.modules };
}

type Inspected = Awaited<ReturnType<typeof inspectGuardPack>>;
export async function activeGuardPacks(fs: FS, items: Inspected[]) {
  const names = new Set<string>();
  const enabled: Inspected[] = [];
  const manifests = new Map<string, string>();
  for (const item of items) {
    const { name, version, modules } = item.manifest;
    if (names.has(name)) throw new Error('Duplicate Guard pack.');
    names.add(name);
    const { value: lock } = await guardInput(fs, 'srijika.pack-' + digest(name) + '.json');
    if (!Value.Check(packLock, lock)) throw new Error('Invalid installed pack lock.');
    const stored = await readPack(fs, lock.current.path);
    if (
      productPackDigest(stored) !== lock.current.digest ||
      stored.name !== name ||
      stored.version !== version ||
      JSON.stringify(stored.modules) !== JSON.stringify(modules)
    )
      throw new Error('Guard requirements do not match installed pack pins.');
    if (lock.active) {
      enabled.push(item);
      manifests.set(name, lock.current.path);
    }
  }
  if (!enabled.length) return enabled;
  const receipts = await inspectPortableModuleReceipts(fs.root);
  let bytes = 128 * 1024 * 1024;
  for (const { manifest } of enabled) {
    const packPath = manifests.get(manifest.name)!;
    for (const pin of manifest.modules) {
      const path = archivePath(packPath, pin.digest);
      const info = await fs.inspectRegularFile(path);
      if (info.nlink !== 1 || (bytes -= info.size) < 0)
        throw new Error('Review the size or links of installed archives.');
      const archive = await readArchive(fs, path);
      if (
        archive.sha256 !== pin.digest ||
        !receipts.some(
          (r) =>
            r.manifest.name === pin.name &&
            r.manifest.version === pin.version &&
            r.integrity === archive.receipt.integrity &&
            r.feature === archive.receipt.feature,
        )
      )
        throw new Error('Guard requires installed module receipts matching the approved release.');
      for (const file of archive.receipt.manifest.files) {
        if (
          (await fs.inspectRegularFile(file.path)).nlink !== 1 ||
          digest((await fs.readBytes(file.path, 1024 * 1024)).data) !== file.sha256
        )
          throw new Error(
            'Installed module source differs from the approved release. Review local edits.',
          );
      }
    }
  }
  return enabled;
}
