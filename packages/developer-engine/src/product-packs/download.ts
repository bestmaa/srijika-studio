import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifiedConnection, withCurrentConnection } from '../backend/modules/connector/session.js';
import { digest, writePlan, type PlannedFile } from '../backend/modules/files.js';
import { archiveLimit } from '../backend/modules/portable/archive/format.js';
import { create } from '../backend/modules/portable/archive/pack.js';
import { present } from '../backend/modules/portable/archive/installed.js';
import { downloadRegistryModule } from '../backend/modules/registry/index.js';
import { privateStorage, trustedOrigin } from '../backend/modules/registry/network.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { parseProductPack, productPackDigest } from './manifest.js';
import {
  archivePath,
  checkPath,
  collector,
  readPack,
  selection,
  type ProductPackOptions,
} from './resolve.js';

export interface ProductPackDownloadOptions extends ProductPackOptions {
  origin: string;
  registryId: string;
  publicKey: string;
  sha256: string;
  token?: string;
  device?: string;
  manifest?: unknown;
}

async function authorize(root: string, origin: string, device?: string, token?: string) {
  if (device !== undefined) {
    if (!device || token !== undefined)
      throw new Error('Choose exactly one registry authorization method.');
    const local = await verifiedConnection(root);
    const session = local.session;
    if (session.connectionId !== device || session.origin !== origin || session.scope !== 'actions')
      throw new Error('Choose an authorized project device for this registry origin.');
    return { local, credential: session.token };
  }
  if (typeof token !== 'string' || !token.trim() || token.length > 4096 || /[\p{Cc}]/u.test(token))
    throw new Error('Supply a registry token or an authorized device.');
  return { local: undefined, credential: token };
}

async function stage(
  root: string,
  path: string,
  options: ProductPackDownloadOptions,
  temp: SrijikaProjectFileSystem,
) {
  const { registryId, publicKey, device, token, sha256 } = options;
  const origin = trustedOrigin(options.origin);
  const fs = await SrijikaProjectFileSystem.open(root);
  checkPath(path);
  const exists = await present(fs, path);
  const manifest =
    options.manifest === undefined ? await readPack(fs, path) : parseProductPack(options.manifest);
  const selected = selection(manifest, options);
  if (sha256 !== selected.digest)
    throw new Error('Supply the trusted pack digest before downloading.');
  if (exists && productPackDigest(await readPack(fs, path)) !== sha256)
    throw new Error('Refusing to replace another pack manifest.');
  const { local, credential } = await authorize(fs.root, origin, device, token);
  // A temporary download directory must not bypass the checkout's private storage boundary.
  await privateStorage(fs.root);
  const pack = collector(selected);
  const existing = new Map<string, string>();
  const files: PlannedFile[] = [];
  for (const pin of manifest.modules) {
    const destination = archivePath(path, pin.digest);
    const output = pin.digest + '.sjm';
    await downloadRegistryModule(temp.root, {
      origin,
      registryId,
      publicKey,
      token: credential,
      name: pin.name,
      version: pin.version,
      sha256: pin.digest,
      output,
    });
    await pack.add(temp, output, pin, destination);
    if (await present(fs, destination)) {
      existing.set(destination, pin.digest);
    } else {
      const { data } = await temp.readBytes(output, archiveLimit);
      if (digest(data) !== pin.digest) throw new Error('Staged archive changed.');
      files.push(create(destination, data.toString('utf8')));
    }
  }
  const result = pack.finish();
  if (!exists) files.push(create(path, JSON.stringify(manifest, null, 2) + '\n'));
  const save = async () => {
    if (exists && productPackDigest(await readPack(fs, path)) !== sha256)
      throw new Error('Product pack changed during download.');
    for (const [destination, sha] of existing) {
      if (
        (await fs.inspectRegularFile(destination)).nlink !== 1 ||
        digest((await fs.readBytes(destination, archiveLimit)).data) !== sha
      )
        throw new Error('Refusing to replace an existing archive.');
    }
    await writePlan(fs, files);
  };
  if (local) {
    const fresh = await verifiedConnection(fs.root);
    if (fresh.file !== local.file || fresh.session.token !== credential)
      throw new Error('Project connection changed.');
    await withCurrentConnection(local, save);
  } else await save();
  return result;
}

/** Check all signed releases and the complete dependency graph before creating project files. */
export async function downloadProductPack(
  root: string,
  path: string,
  options: ProductPackDownloadOptions,
) {
  const scratch = await mkdtemp(join(await realpath(tmpdir()), 'srijika-pack-'));
  try {
    return await stage(root, path, options, await SrijikaProjectFileSystem.open(scratch));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
