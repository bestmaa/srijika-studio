import { posix } from 'node:path';
import { checkKeys, object, revision } from '../../../../extension-validation.js';
import { SRIJIKA_IGNORED_PROJECT_DIRECTORIES } from '../../../../project-filesystem.js';
import { digest } from '../../files.js';
import { fileKind } from '../feature/files.js';
import { portable } from '../feature/scope.js';
import { parsePortableModule, type PortableModuleManifest } from '../manifest.js';

export const archiveLimit = 36 * 1024 * 1024;
export const invalid = () =>
  new Error('Invalid portable archive. Check the manifest, paths, notices and integrity.');
export type Release = { feature: string; manifest: PortableModuleManifest; notices: string[] };
export type Receipt = Release & { integrity: string };

function notices(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > 32 ||
    !value.every(
      (s): s is string =>
        typeof s === 'string' &&
        !!s.trim() &&
        s.length <= 65536 &&
        !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s.replace(/[\r\n\t]/g, '')),
    )
  )
    throw invalid();
  return value;
}

export function release(feature: unknown, input: unknown, license: unknown): Release {
  if (typeof feature !== 'string' || !portable(feature)) throw invalid();
  const manifest = parsePortableModule(input);
  const { files, resources } = manifest;
  const schemas = files.filter(({ path }) => fileKind(path) === 'schema');
  if (
    !files.length ||
    schemas.length !== resources.length ||
    (schemas.length && (schemas.length !== 1 || resources[0] !== posix.basename(feature)))
  )
    throw invalid();
  let last = '';
  for (const { path } of files) {
    if (
      !path.startsWith(feature + '/') ||
      !portable(path) ||
      !fileKind(path) ||
      path <= last ||
      path.split('/').some((part) => SRIJIKA_IGNORED_PROJECT_DIRECTORIES.has(part.toLowerCase()))
    )
      throw invalid();
    last = path;
  }
  const value = { feature, manifest, notices: notices(license) };
  if (Buffer.byteLength(JSON.stringify(value)) > 1024 * 1024 - 128) throw invalid();
  return value;
}

export function parseReceipt(value: unknown): Receipt {
  const row = object(value);
  checkKeys(row, ['feature', 'manifest', 'notices', 'integrity']);
  const integrity = row['integrity'];
  if (typeof integrity !== 'string' || !revision(integrity)) throw invalid();
  return { ...release(row['feature'], row['manifest'], row['notices']), integrity };
}

export function serialize(value: Release, contents: string[]) {
  const integrity = digest(JSON.stringify([1, value, contents]));
  const receipt = { ...value, integrity };
  const source = JSON.stringify({ format: 1, receipt, contents }) + '\n';
  if (Buffer.byteLength(source) > archiveLimit) throw invalid();
  return { receipt, source, sha256: digest(source) };
}

export function verifyArchive(source: string) {
  try {
    if (Buffer.byteLength(source) > archiveLimit) throw invalid();
    const row = object(JSON.parse(source));
    const { integrity, ...value } = parseReceipt(row['receipt']);
    const contents: unknown = row['contents'];
    const { files } = value.manifest;
    if (!Array.isArray(contents) || contents.length !== files.length) throw invalid();
    let remaining = 16 * 1024 * 1024;
    const checked = contents.map((text: unknown, i) => {
      if (
        typeof text !== 'string' ||
        text.length > 1024 * 1024 ||
        text.includes('\0') ||
        Buffer.from(text).toString() !== text
      )
        throw invalid();
      const bytes = Buffer.byteLength(text);
      remaining -= bytes;
      if (bytes > 1024 * 1024 || remaining < 0 || digest(text) !== files[i]!.sha256)
        throw invalid();
      return text;
    });
    // Exact encoding also rejects extra fields, duplicate keys and trailing bytes.
    const result = serialize(value, checked);
    if (result.source !== source || result.receipt.integrity !== integrity) throw invalid();
    return { receipt: result.receipt, sha256: result.sha256, contents: checked };
  } catch {
    throw invalid();
  }
}
