import { checkKeys, object } from '../../../../extension-validation.js';
import { SrijikaProjectFileSystem } from '../../../../project-filesystem.js';
import { writePlan, type PlannedFile } from '../../files.js';
import { exportFeature } from '../feature/index.js';
import { featureOwner, portable } from '../feature/scope.js';
import { release, serialize, verifyArchive, archiveLimit, invalid } from './format.js';

export function create(path: string, source: string): PlannedFile {
  return { path, source, status: 'create', current: null, edited: false };
}

export async function readArchive(fs: SrijikaProjectFileSystem, path: string) {
  if (!portable(path) || !path.endsWith('.sjm') || (await fs.inspectRegularFile(path)).nlink !== 1)
    throw invalid();
  const { data } = await fs.readBytes(path, archiveLimit);
  return verifyArchive(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data));
}

export async function packFeature(
  root: string,
  feature: string,
  planId: string,
  metadata: string,
  output: string,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  if (
    !portable(metadata) ||
    !metadata.endsWith('.json') ||
    !portable(output) ||
    !output.endsWith('.sjm')
  )
    throw new Error('Choose project-relative release JSON and .sjm paths.');
  const { selection, contents } = await exportFeature(root, feature, planId);
  const { policy } = await featureOwner(fs.root, feature);
  if ((await fs.inspectRegularFile(metadata)).nlink !== 1 || !policy.allowsPath(metadata))
    throw new Error('Use a permitted release file.');
  const { source } = await fs.readText(metadata, 1024 * 1024);
  let info: Record<string, unknown>;
  try {
    info = object(JSON.parse(source));
  } catch {
    throw new Error('Use a valid release JSON object.');
  }
  checkKeys(info, [
    'name',
    'version',
    'targets',
    'permissions',
    'dependencies',
    'setup',
    'notices',
  ]);
  const value = release(
    feature,
    {
      schemaVersion: 1,
      name: info['name'],
      version: info['version'],
      targets: info['targets'],
      dependencies: info['dependencies'],
      permissions: info['permissions'],
      setup: info['setup'],
      resources: selection.resources,
      files: selection.files.map(({ path, sha256 }) => ({ path, sha256 })),
    },
    info['notices'],
  );
  for (const text of [...value.manifest.setup, ...value.notices])
    if (!policy.allowsText(text.replace(/[\r\n\t]/g, ' ')))
      throw new Error('Review withheld release metadata.');
  const result = serialize(
    value,
    Array.from(contents.values(), (bytes) => Buffer.from(bytes).toString()),
  );
  verifyArchive(result.source);
  await writePlan(fs, [create(output, result.source)]);
  return { path: output, sha256: result.sha256, manifest: value.manifest };
}
