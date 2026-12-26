import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  applyModuleRecovery,
  listModuleRecoveries,
  planModuleRecovery,
  writeModuleUpgrade,
} from '../src/backend/modules/recovery.js';
import * as recoveryFiles from '../src/backend/modules/recovery-files.js';
import { describeFile, digest } from '../src/backend/modules/files.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';

it('recovers a journal interrupted between backing up and replacing managed output', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'module-recovery-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const fs = await SrijikaProjectFileSystem.open(root);
  await mkdir(join(root, 'src'));
  const changed = 'src/changed.ts';
  const interrupted = 'src/interrupted.ts';
  const before = 'export const label = "old";\n';
  const after = 'export const label = "new";\n';
  await writeFile(join(root, changed), before);
  await writeFile(join(root, interrupted), before);
  const plans = await Promise.all(
    [changed, interrupted].map((path) => describeFile(fs, path, after, digest(before))),
  );
  const replace = recoveryFiles.replaceRecoveryFile;
  const failing = vi
    .spyOn(recoveryFiles, 'replaceRecoveryFile')
    .mockImplementation(async (fs, path, current, source, mode, id) => {
      if (path !== interrupted) return replace(fs, path, current, source, mode, id);
      await rename(fs.resolve(path), fs.resolve(recoveryFiles.recoveryArtifact(path, id, 'bak')));
      throw new Error('Simulated interrupted source replacement.');
    });
  try {
    await expect(writeModuleUpgrade(fs, plans, {})).rejects.toThrow(/Recovery ID [a-f0-9]{32}/u);
  } finally {
    failing.mockRestore();
  }
  expect(await readFile(join(root, changed), 'utf8')).toBe(after);
  await expect(readFile(join(root, interrupted))).rejects.toMatchObject({ code: 'ENOENT' });
  const snapshots = await listModuleRecoveries(root);
  expect(snapshots).toHaveLength(1);
  const recovery = snapshots[0]!;
  expect(recovery.completed).toBe(false);
  const plan = await planModuleRecovery(root, recovery.recoveryId);
  expect(plan.blockers).toEqual([]);
  expect(plan.files).toEqual([
    { path: changed, status: 'restore' },
    { path: interrupted, status: 'restore' },
  ]);
  await applyModuleRecovery(root, recovery.recoveryId, plan.planId!);
  for (const path of [changed, interrupted])
    expect(await readFile(join(root, path), 'utf8')).toBe(before);
  const restored = await planModuleRecovery(root, recovery.recoveryId);
  expect(restored.restored).toBe(true);
  expect(restored).not.toHaveProperty('planId');
});
