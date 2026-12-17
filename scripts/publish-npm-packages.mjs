import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { bundles, checkExisting, verified, verifyBytes } from './release-artifacts.mts';
import { assertNativePreviewContext, assertNativePreviewPackage } from './native-npm-preview.mjs';

if (process.env['GITHUB_ACTIONS'] !== 'true') {
  throw new Error('npm publishing is restricted to the reviewed GitHub Actions workflow.');
}

const root = resolve(import.meta.dirname, '..');
const nativePreview = process.env['SRIJIKA_NATIVE_PREVIEW'] === 'true';
if (nativePreview) assertNativePreviewContext(process.env);
const files = nativePreview
  ? []
  : await verified(bundles, process.env['SRIJIKA_RELEASE_SHA256'] ?? '');
const directories = nativePreview
  ? ['packages/native']
  : ['packages/cli', 'packages/mcp-server', 'packages/create-srijika', 'packages/native'];
const publishWithProvenance = process.env['NPM_CONFIG_PROVENANCE'] === 'true';

const pending = [];
for (const relativeDirectory of directories) {
  const directory = resolve(root, relativeDirectory);
  const manifest = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8'));
  if (nativePreview) assertNativePreviewPackage(manifest, process.env);
  const file = files.find(
    (entry) => entry.name === manifest.name && entry.version === manifest.version,
  );
  if (!nativePreview && !file) throw new Error('Missing verified archive for ' + manifest.name);
  const archive = file && resolve(bundles, file.filename);
  const specifier = `${manifest.name}@${manifest.version}`;
  const existing = spawnSync('npm', ['view', specifier, 'dist.integrity', '--json'], {
    encoding: 'utf8',
  });
  if (existing.status === 0) {
    if (file) checkExisting(file, existing.stdout);
    console.log(`Skipping ${specifier}; it is already published.`);
    continue;
  }
  if (!`${existing.stderr}\n${existing.stdout}`.includes('E404')) {
    throw new Error(existing.stderr || `Unable to query ${specifier}.`);
  }
  pending.push({ specifier, file, archive, directory });
}

for (const { specifier, file, archive, directory } of pending) {
  if (file && archive) verifyBytes(file, await readFile(archive));
  console.log(
    `Publishing ${specifier}${publishWithProvenance ? ' with npm provenance' : ' from the reviewed GitHub Actions workflow'}.`,
  );
  const publishArguments = [
    'publish',
    ...(archive ? [archive, '--ignore-scripts'] : []),
    '--access',
    'public',
  ];
  if (nativePreview) publishArguments.push('--tag', 'native-preview');
  if (publishWithProvenance) publishArguments.push('--provenance');
  const published = spawnSync('npm', publishArguments, {
    cwd: directory,
    stdio: 'inherit',
  });
  if (published.status !== 0) throw new Error(`Publishing ${specifier} failed.`);
}
