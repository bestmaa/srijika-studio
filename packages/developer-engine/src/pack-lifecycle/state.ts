import { Value } from '@sinclair/typebox/value';
import { Type } from '@sinclair/typebox';
import semver from 'semver';
import { digest, readCurrent } from '../backend/modules/files.js';
import { resolveProductPack, type ProductPackOptions } from '../product-packs/index.js';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';

export const packActions = [
  'install',
  'upgrade',
  'disable',
  'enable',
  'remove',
  'rollback',
] as const;
export type PackAction = (typeof packActions)[number];

const exact = { additionalProperties: false };
const pin = Type.Object(
  { path: Type.String({ maxLength: 512 }), digest: Type.String({ pattern: '^[a-f0-9]{64}$' }) },
  exact,
);
export const packLock = Type.Object(
  {
    version: Type.Literal(1),
    active: Type.Boolean(),
    current: pin,
    previous: Type.Union([pin, Type.Null()]),
  },
  exact,
);
const json = (object: unknown) => JSON.stringify(object, null, 2) + '\n';

export async function selection(
  fs: SrijikaProjectFileSystem,
  path: string,
  action: PackAction,
  options: ProductPackOptions,
) {
  if (!packActions.includes(action)) throw new Error('Unsupported product pack operation.');
  const selected = await resolveProductPack(fs.root, path, options);
  const name = selected.manifest.name;
  const record = 'srijika.pack-' + digest(name) + '.json';
  const source = await readCurrent(fs, record);
  const raw: unknown = source === undefined ? null : JSON.parse(source);
  if (
    source !== undefined &&
    (!Value.Check(packLock, raw) ||
      json(raw) !== source ||
      (await fs.inspectRegularFile(record)).nlink !== 1)
  )
    throw new Error('Invalid product pack lock.');
  const saved = Value.Check(packLock, raw) ? raw : null;
  if ((saved === null) !== (action === 'install'))
    throw new Error(
      saved ? 'This pack is already installed.' : 'Install the pack before changing it.',
    );
  const replacing = action === 'upgrade' || action === 'rollback';
  const incoming = { path, digest: selected.digest };
  const old =
    saved && (saved.current.digest !== selected.digest || saved.current.path !== path)
      ? await resolveProductPack(fs.root, saved.current.path, {
          ...options,
          sha256: saved.current.digest,
        })
      : saved
        ? selected
        : null;
  if (old && (old.manifest.name !== name || (!replacing && old.digest !== selected.digest)))
    throw new Error('Select the current pinned release.');
  if (action === 'upgrade' && (!old || !semver.gt(selected.manifest.version, old.manifest.version)))
    throw new Error('An upgrade must pin a newer pack version.');
  if (action === 'rollback' && saved?.previous?.digest !== selected.digest)
    throw new Error('Choose the previous pinned pack for rollback.');
  if (saved && action !== 'remove' && saved.active === (action === 'enable'))
    throw new Error(
      saved.active
        ? 'This pack is already enabled.'
        : 'This pack is disabled. Enable it before this operation.',
    );
  const active = action !== 'disable' && action !== 'remove';
  const next =
    action === 'remove'
      ? null
      : json({
          version: 1,
          active,
          current: incoming,
          previous: replacing ? saved!.current : (saved?.previous ?? null),
        });
  return {
    record,
    source,
    next,
    selected,
    old,
    before: saved?.active ? old : null,
    after: active ? selected : null,
    saved,
  };
}
