import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { digest } from '../src/backend/modules/files.js';
import { serialize } from '../src/backend/modules/portable/archive/format.js';
import { parseProductPack } from '../src/product-packs/index.js';

export async function temporary() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'sj-pack-')));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

export function sample(
  name: string,
  dependencies: string[] = [],
  owner = name.split('/').at(-1)!,
  count = 1,
) {
  const feature = 'src/features/' + owner;
  const contents = Array.from(
    { length: count },
    (_, index) => "throw Error('unexecuted " + index + "');\n",
  );
  return serialize(
    {
      feature,
      manifest: {
        schemaVersion: 1,
        name,
        version: '1.0.0',
        targets: [{ target: 'typescript', requires: ['builtin'] }],
        dependencies: dependencies.map((name) => ({ name, version: '1.0.0' })),
        permissions: [],
        resources: [],
        setup: [],
        files: contents.map((source, index) => ({
          path: feature + '/test-' + String(index).padStart(4, '0') + '.test.ts',
          sha256: digest(source),
        })),
      },
      notices: ['SPDX-License-Identifier: MIT'],
    },
    contents,
  );
}

export const archives = [sample('@shop/cart', ['core']), sample('core')];

export function manifestOf(items = archives) {
  return parseProductPack({
    schemaVersion: 1,
    name: '@shop/starter',
    version: '1.0.0',
    modules: items.map(
      ({
        sha256,
        receipt: {
          manifest: { name, version },
        },
      }) => ({ name, version, digest: sha256 }),
    ),
  });
}

export async function save(root: string, items = archives, manifest = manifestOf(items)) {
  await writeFile(join(root, 'pack.json'), JSON.stringify(manifest));
  for (const item of items) await writeFile(join(root, item.sha256 + '.sjm'), item.source);
}
