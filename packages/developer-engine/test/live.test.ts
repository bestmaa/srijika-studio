import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect, vi, onTestFinished } from 'vitest';
import { readLiveContext, startLiveInspection, stopLiveInspection } from '../src/backend/live.js';
import { liveReader } from '../src/backend/live-query.js';
import { validateLiveQuery } from '../src/backend/live-input.js';

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-live-test-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'srijika.config.json'), '{}');
  await writeFile(join(root, 'menu.ts'), 'export const menu=1;');
  return root;
}

const query = { selector: 'file:menu.ts' };

it('samples concurrent work once and detects saves with no watcher', async () => {
  const root = await project();
  const reader = await liveReader(root);
  const responses = await Promise.all(Array.from({ length: 8 }, () => reader.read(query)));
  expect(reader.samples()).toBe(2);
  for (const reply of responses) expect(reply).toEqual(responses[0]);
  await writeFile(join(root, 'menu.ts'), 'export const menu=2;');
  expect(await reader.read(query)).not.toEqual(responses[0]);
  reader.stop();
  await expect(reader.read(query)).rejects.toThrow('closed');
});

it('isolates simultaneous project roots, invalid inputs and closing a reader', async () => {
  const a = await project(),
    b = await project();
  await writeFile(join(b, 'menu.ts'), 'export const menu=3;');
  vi.stubEnv('XDG_CACHE_HOME', a);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const first = await startLiveInspection(a);
  try {
    const second = await startLiveInspection(b);
    try {
      const active = { required: true };
      const [one, two] = await Promise.all([
        readLiveContext(a, query, active),
        readLiveContext(b, query, active),
      ]);
      expect(one).not.toEqual(two);
      await first.stop();
      await expect(readLiveContext(a, query, active)).rejects.toThrow('No live session');
      expect(await readLiveContext(b, query, active)).toEqual(two);
      await writeFile(join(b, 'srijika.database.json'), '{}');
      await expect(readLiveContext(b, query, active)).rejects.toThrow();
    } finally {
      await second.stop();
    }
  } finally {
    await first.stop();
  }
});

it('accepts only bounded project-local page requests', () => {
  for (const options of [
    { root: 'other' },
    { selector: '' },
    { limit: 0 },
    { limit: 101 },
    { tokens: 1.5 },
    { tokens: 16385 },
    { ack: '0' },
    { revision: 'invalid' },
    { evidence: true },
    { command: 'write' },
  ])
    expect(() => validateLiveQuery({ ...query, ...options })).toThrow();
});

it('releases the project lease before acknowledging stop and redacts fallback errors', async () => {
  const root = await project();
  vi.stubEnv('XDG_CACHE_HOME', root);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const original = await startLiveInspection(root);
  try {
    await stopLiveInspection(root);
    const next = await startLiveInspection(root);
    try {
      await writeFile(join(root, 'srijika.database.json'), '{}');
      const rejected = readLiveContext(root, query, { required: true });
      await expect(rejected).rejects.toThrow('Live query failed');
    } finally {
      await next.stop();
    }
    await expect(readLiveContext(root, query)).rejects.toThrow('Live query failed');
  } finally {
    await original.stop();
  }
});
