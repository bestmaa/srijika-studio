import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createBlueprint, previewBlueprint } from '../src/blueprint-create.js';
import { runSrijikaCli } from '../src/cli.js';

async function temporary() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'blueprint-create-')));
  onTestFinished(async () => {
    vi.restoreAllMocks();
    await rm(parent, { recursive: true, force: true });
  });
  return { parent, dir: join(parent, 'studio'), file: join(parent, 'local.json') };
}

it('previews a product without writes and creates reviewed, editable sources only once', async () => {
  const { parent, dir } = await temporary();
  const cmd = ['create', dir, '--blueprint', 'game', '--json'];
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(await runSrijikaCli(cmd)).toBe(0);
  const review = JSON.parse(String(log.mock.lastCall![0])) as {
    planId: string;
    plan: { id: string };
  };
  expect(await readdir(parent)).toEqual([]);
  expect(await runSrijikaCli([...cmd, '--apply', review.planId])).toBe(0);
  const read = (name: string) => readFile(join(dir, name), 'utf8');
  expect(JSON.parse(await read('srijika.blueprint.json'))).toMatchObject({ id: 'game' });
  expect(JSON.parse(await read('srijika.blueprint.lock.json'))).toMatchObject({
    approval: review.planId,
    definition: review.plan.id,
  });
  await writeFile(join(dir, 'README.md'), 'hand edited');
  await expect(runSrijikaCli([...cmd, '--apply', review.planId])).rejects.toThrow(/already exists/);
  expect(await read('README.md')).toBe('hand edited');
  expect(await readdir(parent)).toEqual(['studio']);
}, 15000);

it('binds approvals to source bytes, generator version and destination', async () => {
  const { dir, file, parent } = await temporary();
  const body = JSON.stringify({ version: 1, id: 'custom', owners: ['lantern', 'spark'] });
  await writeFile(file, body);
  const review = await previewBlueprint(dir, file, 'v1');
  expect(await previewBlueprint(dir, file, 'v1')).toEqual(review);
  await expect(createBlueprint(dir, file, 'v2', review.planId)).rejects.toThrow(/stale/);
  await expect(createBlueprint(join(parent, 'other'), file, 'v1', review.planId)).rejects.toThrow(
    /stale/,
  );
  await writeFile(file, body + '\n');
  await expect(createBlueprint(dir, file, 'v1', review.planId)).rejects.toThrow(/stale/);
  expect(await readdir(parent)).toEqual(['local.json']);
  await writeFile(file, '{"version":1,"id":"game","id":"custom"}');
  await expect(previewBlueprint(dir, file, 'v1')).rejects.toThrow(/Duplicate/);
  await expect(previewBlueprint(join(parent, 'CON'), 'game', 'v1')).rejects.toThrow(/portable/);
});

it('removes interrupted staged output and permits a clean retry with the same approval', async () => {
  const { dir, parent } = await temporary();
  const review = await previewBlueprint(dir, 'custom', 'v1');
  const stop = new AbortController();
  const check = vi
    .spyOn(stop.signal, 'throwIfAborted')
    .mockImplementationOnce(() => undefined)
    .mockImplementationOnce(() => {
      throw new Error('Cancelled');
    });
  await expect(createBlueprint(dir, 'custom', 'v1', review.planId, stop.signal)).rejects.toThrow(
    'Cancelled',
  );
  expect(check).toHaveBeenCalledTimes(2);
  expect(await readdir(parent)).toEqual([]);
  const result = await createBlueprint(dir, 'custom', 'v1', review.planId);
  expect(result.verification.checked).toBeGreaterThan(0);
}, 15000);
