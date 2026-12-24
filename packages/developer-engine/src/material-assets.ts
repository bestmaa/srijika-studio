import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { projectIdentity } from './artifact-store.js';
import { digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { readScene } from './scene.js';
import { materialInput, materialFile } from './material-model.js';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export interface MaterialSuggestion {
  revision: string;
  file: string;
  method: 'gzip' | 'opaque-rgb8';
  bytes: number;
  copyBytes: number;
  sourceSha256: string;
  copySha256: string;
}
const unchanged = () => new Error('Review the latest material inputs before preparing a copy.');
export async function materialAssets(root: string) {
  const fs = await FS.open(root);
  const { profile, locations } = await readScene(fs);
  const policy = await disclosurePolicy(root);
  if (!policy.allowsPath(materialFile) || (await fs.inspectRegularFile(materialFile)).nlink !== 1)
    throw new Error('Unavailable material metadata.');
  const { source } = await fs.readText(materialFile, 256 * 1024);
  const { settings, at } = materialInput(source);
  if (settings.scene !== profile.id)
    throw new Error('Select material metadata for the current scene.');
  const policies = new Map([['', policy]]);
  const assets = new Map(profile.assets.map((a) => [a.kind + '/' + a.id, a]));
  const files = new Map<string, { data: Uint8Array; hash: string }>();
  let bytes = 0;
  for (const item of assets.values()) {
    const file = item.file;
    if (!file || files.has(file)) continue;
    for (let folder = posix.dirname(file); folder !== '.'; folder = posix.dirname(folder)) {
      if (
        policies.has(folder + '/') ||
        !(await fs.isRegularFile(folder + '/srijika.disclosure.json'))
      )
        continue;
      if (policies.size >= 64) throw new Error('Too many nested disclosure policies.');
      policies.set(folder + '/', await disclosurePolicy(fs.resolve(folder)));
    }
    for (const [prefix, p] of policies)
      if (file.startsWith(prefix) && !p.allowsPath(file.slice(prefix.length)))
        throw new Error('Withheld material input.');
    if (!(await fs.isRegularFile(file))) continue;
    if ((await fs.inspectRegularFile(file)).nlink !== 1) throw unchanged();
    const { data, size } = await fs.readBytes(file, 16 * 1024 * 1024);
    if ((bytes += size) > 64 * 1024 * 1024) throw unchanged();
    files.set(file, { data, hash: sha(data) });
  }
  const allows = (value: string) => [...policies.values()].every((p) => p.allowsText(value));
  JSON.stringify(settings, (_key, value: unknown) => {
    if (typeof value === 'string' && !allows(value)) throw new Error('Withheld material input.');
    return value;
  });
  const revision = digest(
    JSON.stringify([
      await projectIdentity(fs),
      profile.revision,
      digest(source),
      [...policies.values()].map((p) => p.revision),
      [...files].map(([path, item]) => [path, item.hash]),
    ]),
  );
  function shaderSource(file: string) {
    const raw = files.get(file);
    if (!raw || raw.data.length > 256 * 1024) return;
    let source: string;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(raw.data);
    } catch {
      return;
    }
    const lines = source.split(/\r?\n/);
    if (lines.length > 16384 || !source.trim()) return;
    for (const [prefix, p] of policies)
      if (
        file.startsWith(prefix) &&
        !lines.every((line) => p.allowsExcerpt(file.slice(prefix.length), line))
      )
        return;
    return source;
  }
  return { profile, locations, assets, files, settings, at, bytes, allows, revision, shaderSource };
}
export type MaterialAssets = Awaited<ReturnType<typeof materialAssets>>;

function opaque(data: Uint8Array) {
  const output = new Uint8Array((data.length / 4) * 3);
  let next = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] !== 255) return;
    for (let k = 0; k < 3; k++) output[next++] = data[i + k]!;
  }
  const check = new Uint8Array(data.length);
  next = 0;
  for (let i = 0; i < check.length; i += 4) {
    for (let k = 0; k < 3; k++) check[i + k] = output[next++]!;
    check[i + 3] = 255;
  }
  if (!Buffer.from(data).equals(check)) throw unchanged();
  return output;
}
function candidate(state: MaterialAssets, file: string, method: MaterialSuggestion['method']) {
  const original = state.files.get(file);
  if (
    !original ||
    !original.data.length ||
    !/\.(?:rgba8?|rgb|png|jpe?g|webp|ktx2?|dds|mesh|glb|bin|obj)$/iu.test(file)
  )
    return;
  const refs = [...state.assets.values()].filter((a) => a.file === file);
  if (!refs.length || refs.some((a) => (a.kind !== 'texture' && a.kind !== 'mesh') || a.runtime))
    return;
  const { data, hash } = original;
  let copy: Uint8Array;
  if (method === 'opaque-rgb8') {
    if (!/\.rgba8?$/iu.test(file)) return;
    if (
      !refs.every(
        (a) =>
          a.kind === 'texture' &&
          state.settings.textures?.some(
            (t) => t.id === a.id && t.width * t.height * 4 === data.length,
          ),
      )
    )
      return;
    const packed = opaque(data);
    if (!packed) return;
    copy = packed;
  } else if (method === 'gzip') {
    copy = gzipSync(data, { level: 6 });
    if (copy.length >= data.length) return;
    if (!gunzipSync(copy, { maxOutputLength: data.length }).equals(data)) throw unchanged();
  } else return;
  const suggestion: MaterialSuggestion = {
    revision: state.revision,
    file,
    method,
    bytes: data.length,
    copyBytes: copy.length,
    sourceSha256: hash,
    copySha256: sha(copy),
  };
  return { suggestion, copy };
}
export function savings(state: MaterialAssets) {
  const suggestions: MaterialSuggestion[] = [];
  let potentialBytes = 0;
  for (const file of state.files.keys()) {
    let best = 0;
    for (const method of ['gzip', 'opaque-rgb8'] as const) {
      const entry = candidate(state, file, method);
      if (!entry) continue;
      const { suggestion } = entry;
      suggestions.push(suggestion);
      best = Math.max(best, suggestion.bytes - suggestion.copyBytes);
    }
    potentialBytes += best;
  }
  return { suggestions, potentialBytes };
}
export async function verifiedAssetCopy(
  root: string,
  review: MaterialSuggestion,
): Promise<Uint8Array> {
  const selected = structuredClone(review);
  const state = await materialAssets(root);
  if (selected.revision !== state.revision) throw unchanged();
  const entry = candidate(state, selected.file, selected.method);
  if (
    !entry ||
    Object.entries(entry.suggestion).some(
      ([key, value]) => selected[key as keyof MaterialSuggestion] !== value,
    )
  )
    throw unchanged();
  return entry.copy;
}
