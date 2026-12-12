import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { createServiceWorkspace, projectContext } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

it('matches the context engine and checks diagrams without overwriting them', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'cli-focus-')));
  const root = join(parent, 'shop');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const run = (...args: string[]) => runSrijikaCli(['context', '--project', root, ...args]);
  try {
    await createServiceWorkspace(root, 'sqlite', ['storefront', 'seller']);
    expect(await run('orders', '--json', '--limit', '3')).toBe(0);
    const serialized = String(log.mock.lastCall?.[0]);
    expect(JSON.parse(serialized)).toEqual(await projectContext(root, 'orders', { limit: 3 }));
    expect(await run('orders', '--depth', '1')).toBe(0);
    expect(log.mock.lastCall?.[0]).toContain('Truncated');
    const flags = ['--graph', '--format', 'markdown'];
    expect(await run(...flags)).toBe(0);
    const diagram = String(log.mock.lastCall?.[0]);
    expect(diagram).toContain('flowchart LR');
    await writeFile(join(root, 'graph.md'), diagram + '\n');
    expect(await run(...flags, '--check', 'graph.md')).toBe(0);
    await writeFile(join(root, 'apps/seller/app/Test.tsx'), 'export const Test=()=>null');
    await expect(run(...flags, '--check', 'graph.md')).rejects.toThrow('Outdated graph');
    await expect(run('orders', '--depth', '-1')).rejects.toThrow();
  } finally {
    log.mockRestore();
    await rm(parent, { recursive: true, force: true });
  }
});
