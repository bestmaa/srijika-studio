import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { sourceRevision } from '../src/backend/modules/connector/inventory.js';
import { sourceLimits } from '../src/backend/modules/connector/projection.js';
import { digest } from '../src/backend/modules/files.js';
import { serialize } from '../src/backend/modules/portable/archive/format.js';
import { recordName } from '../src/backend/modules/portable/archive/installed.js';
import { create } from '../src/backend/modules/portable/archive/pack.js';
import { planProductPackChange, applyProductPackChange } from '../src/pack-lifecycle/index.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { sample, save, temporary } from './product-packs-fixture.js';

const options = { bindings: ['builtin'] };
const locks = ['srijika.portable.lock'];
const block = 'é'.repeat(512 * 1024);

function large(name: string) {
  const {
    receipt: { feature, manifest },
  } = sample(name);
  return serialize({ feature, manifest, notices: Array<string>(16).fill('é'.repeat(32000)) }, [
    "throw Error('unexecuted 0');\n",
  ]);
}

it('blocks aggregate receipts before creating an installation that cannot be inspected', async () => {
  const root = await temporary();
  await initializeBackend(root, 'sqlite');
  const records = join(root, 'srijika.portable');
  await mkdir(records);
  for (let i = 0; i < 8; i++) {
    const name = 'installed' + i;
    const { receipt } = large(name);
    await writeFile(join(records, recordName(name)), JSON.stringify(receipt) + '\n');
  }
  const release = large('incoming');
  await save(root, [release]);
  const plan = await planProductPackChange(root, 'pack.json', 'install', options);
  expect(plan.planId).toBeNull();
  expect(plan.blockers.join(' ')).toContain('8 MiB');
  await expect(readFile(join(records, recordName('incoming')))).rejects.toMatchObject({
    code: 'ENOENT',
  });
}, 30000);

it('rejects an approved installation if its resulting source exceeds the inventory budget', async () => {
  const root = await temporary();
  await initializeBackend(root, 'sqlite');
  const {
    receipt: { feature, manifest },
  } = sample('incoming');
  const source = block;
  manifest.files[0]!.sha256 = digest(source);
  await save(root, [serialize({ feature, manifest, notices: ['MIT'] }, [source])]);
  const plan = await planProductPackChange(root, 'pack.json', 'install', options);
  expect(plan.planId).toBeTruthy();
  for (let i = 0; i < 31; i++) await writeFile(join(root, 'chunk' + i + '.css'), block);
  await expect(
    applyProductPackChange(root, 'pack.json', 'install', plan.planId!, options),
  ).rejects.toThrow(/Projected inventory exceeds 32 MiB/);
  await expect(readFile(join(root, manifest.files[0]!.path))).rejects.toMatchObject({
    code: 'ENOENT',
  });
}, 30000);

it('counts final source bytes in UTF-8, credits replacements and removals and keeps the current revision stable', async () => {
  const root = await temporary();
  const fs = await SrijikaProjectFileSystem.open(root);
  await writeFile(join(root, 'old.ts'), 'edited');
  await writeFile(join(root, 'extra.go'), 'old');
  const before = await sourceRevision(fs);
  const files = [
    ...Array.from({ length: 31 }, (_, i) => create('file' + i + '.ts', block)),
    { ...create('old.ts', block), status: 'update' as const },
    { path: 'extra.go', status: 'remove' as const, current: 'unused' },
    create('notes.md', 'not indexed'),
  ];
  expect(await sourceRevision(fs, { files, locks })).toBe(before);
  await expect(
    sourceRevision(fs, { files: [...files, create('srijika.pack-demo.json', '\n')], locks }),
  ).rejects.toThrow(/32 MiB/);
  await expect(
    sourceRevision(fs, { files: [create('bad.ts', block + 'a')], locks }),
  ).rejects.toThrow(/1 MiB/);
});

it('counts source additions and pack locks while excluding non-source receipts from the file cap', async () => {
  const fs = await SrijikaProjectFileSystem.open(await temporary());
  const files = Array.from({ length: 4095 }, (_, i) => create('unit' + i + '.ts', ''));
  files.push(create('srijika.pack-test.json', '{}'), create('srijika.portable/pin.json', '{}'));
  await expect(sourceRevision(fs, { files, locks })).resolves.toMatch(/^[a-f0-9]{64}$/u);
  files.push(create('extra.sql', ''));
  await expect(sourceRevision(fs, { files, locks })).rejects.toThrow(/4096 source/);
});

it('reserves structural headroom before and under an application lock, even for unindexed files', async () => {
  const root = await temporary();
  const fs = await SrijikaProjectFileSystem.open(root);
  const files = [
    create('public/docs/a.md', ''),
    create('public/docs/b.md', ''),
    create('srijika.portable/item.json', ''),
  ];
  expect(await sourceLimits(fs, { files, locks })).toMatchObject({
    maximumDirectories: 4092,
    maximumEntries: 32761,
  });
  expect(
    await sourceLimits(fs, {
      files: [{ path: 'old.ts', current: 'old', status: 'remove' }],
      locks,
    }),
  ).toMatchObject({ maximumEntries: 32767 });
  await mkdir(join(root, locks[0]!));
  expect(await sourceLimits(fs, { files, locks })).toMatchObject({
    maximumDirectories: 4093,
    maximumEntries: 32762,
  });
  await expect(
    sourceRevision(fs, { files: [create('a/'.repeat(32) + 'deep.md', '')], locks }),
  ).rejects.toThrow(/depth/);
});
