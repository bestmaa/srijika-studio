import { createPublicKey, verify } from 'node:crypto';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import semver from 'semver';
import { identifier, revision, version } from '../../../extension-validation.js';
import { SrijikaProjectFileSystem } from '../../../project-filesystem.js';
import { digest, writePlan } from '../files.js';
import { archiveLimit, verifyArchive } from '../portable/archive/format.js';
import { create } from '../portable/archive/pack.js';
import { portable } from '../portable/feature/scope.js';
import { moduleName } from '../portable/manifest.js';
import { fetchText, parseResponse, privateStorage, trustedOrigin } from './network.js';

export interface RegistrySelection {
  origin: string;
  registryId: string;
  publicKey: string;
  name: string;
  version: string;
  offline?: boolean;
  token?: string;
}

const closed = { additionalProperties: false };
const discovery = Type.Object(
  { schemaVersion: Type.Literal(1), registryId: Type.String() },
  closed,
);
const envelope = Type.Object({ payload: Type.String(), signature: Type.String() }, closed);
const metadata = Type.Object(
  {
    ...discovery.properties,
    name: moduleName,
    version: Type.String(),
    sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
    bytes: Type.Integer({ minimum: 1, maximum: archiveLimit }),
    expiresAt: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
    revoked: Type.Boolean(),
  },
  closed,
);
export type RegistryMetadata = Static<typeof metadata>;
const limit = 16 * 1024;

function decode(value: string) {
  const bytes = Buffer.from(value, 'base64');
  if (!value || bytes.toString('base64') !== value)
    throw new Error('Expected canonical base64 registry data.');
  return bytes;
}

function readMetadata(text: string, selection: RegistrySelection) {
  const { registryId, name, version, publicKey } = selection;
  const signed = parseResponse(text);
  const key = createPublicKey({ key: decode(publicKey), type: 'spki', format: 'der' });
  if (
    !Value.Check(envelope, signed) ||
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, decode(signed.payload), key, decode(signed.signature))
  )
    throw new Error('Invalid registry signature.');
  const pin = parseResponse(
    new TextDecoder('utf-8', { fatal: true }).decode(decode(signed.payload)),
  );
  if (
    !Value.Check(metadata, pin) ||
    pin.registryId !== registryId ||
    pin.name !== name ||
    pin.version !== version
  )
    throw new Error('Registry metadata does not match the requested release.');
  return pin;
}

function requireCurrent(pin: RegistryMetadata) {
  if (pin.revoked) throw new Error('Registry release revoked.');
  const now = Date.now();
  if (pin.expiresAt <= now || pin.expiresAt > now + 86400000)
    throw new Error('Registry metadata expired or exceeds the 24 hour lifetime.');
}

async function resolveRelease(root: string, selection: RegistrySelection) {
  const { name, version: release, registryId, publicKey, token, offline } = selection;
  const origin = trustedOrigin(selection.origin);
  if (
    !identifier(registryId) ||
    !Value.Check(moduleName, name) ||
    !version(release) ||
    !semver.valid(release) ||
    publicKey.length > 256
  )
    throw new Error('Choose a registry, module name, signing key and exact semantic version.');
  const project = await SrijikaProjectFileSystem.open(root);
  const store = await privateStorage(project.root);
  const key = digest(JSON.stringify([origin, registryId, publicKey, name, release]));
  const file = key + '.metadata';
  const revoked = key + '.revoked';
  if (await store.read(revoked, 1)) throw new Error('Registry release revoked.');
  const prior = await store.read(file, limit);
  const previous = prior && readMetadata(prior, selection);
  const query = new URLSearchParams({ name, version: release }).toString();
  const url = origin + '/registry/v1/';
  let pin;
  if (offline) {
    if (!previous) throw new Error('No cached registry metadata.');
    pin = previous;
  } else {
    const info = parseResponse(await fetchText(origin + '/registry/discovery', limit, token));
    if (!Value.Check(discovery, info) || info.registryId !== registryId)
      throw new Error('Unexpected registry identity or protocol.');
    const signed = await fetchText(url + 'metadata?' + query, limit, token);
    pin = readMetadata(signed, selection);
    if (pin.revoked) await store.save(revoked, '1');
    requireCurrent(pin);
    if (previous && (previous.sha256 !== pin.sha256 || previous.bytes !== pin.bytes))
      throw new Error('Registry changed an immutable release.');
    await store.save(file, signed);
  }
  requireCurrent(pin);
  return { project, store, key, pin, url: url + 'archive?' + query + '&sha256=' + pin.sha256 };
}

export async function inspectRegistryModule(root: string, selection: RegistrySelection) {
  return (await resolveRelease(root, { ...selection })).pin;
}

export async function downloadRegistryModule(
  root: string,
  options: RegistrySelection & { sha256: string; output: string },
) {
  const { sha256, output, ...selection } = options;
  if (!revision(sha256) || !portable(output) || !output.endsWith('.sjm'))
    throw new Error('Choose a trusted SHA-256 pin and new project-relative .sjm file.');
  const { project, store, key, pin, url } = await resolveRelease(root, selection);
  if (pin.sha256 !== sha256) throw new Error('Registry digest does not match the requested pin.');
  const file = key + '.archive';
  const source = selection.offline
    ? await store.read(file, pin.bytes)
    : await fetchText(url, pin.bytes, selection.token);
  if (!source || Buffer.byteLength(source) !== pin.bytes || digest(source) !== pin.sha256)
    throw new Error('Missing or mismatched registry archive.');
  const { receipt } = verifyArchive(source);
  if (receipt.manifest.name !== pin.name || receipt.manifest.version !== pin.version)
    throw new Error('Registry archive identity mismatch.');
  if (!selection.offline) await store.save(file, source);
  requireCurrent(pin);
  if (await store.read(key + '.revoked', 1)) throw new Error('Registry release revoked.');
  await writePlan(project, [create(output, source)]);
  return { path: output, sha256, manifest: receipt.manifest };
}
