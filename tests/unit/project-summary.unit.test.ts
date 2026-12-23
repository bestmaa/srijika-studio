import { mkdir, mkdtemp, readFile, realpath, rm, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { refreshProjectSummary } from '../../packages/developer-engine/src';

it('refreshes one revision, tracks same-length edits and protects local notes and output', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'project-notes-')));
  const out = join(root, '.srijika', 'summary');
  const read = (name: string) => readFile(join(out, name), 'utf8');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const run = (op: string) => runSrijikaCli(['summary', op, '--project', root, '--json']);
  try {
    await mkdir(join(root, '.srijika'));
    await writeFile(join(root, '.srijika/decisions.md'), 'Keep this decision.');
    await writeFile(join(root, 'srijika.config.json'), '{}');
    await writeFile(join(root, 'pricing.ts'), "export const price = 'secret-A';");
    await writeFile(join(root, 'order.test.ts'), "import './pricing';");
    expect(await run('check')).toBe(1);
    expect(await run('refresh')).toBe(0);
    const first = await read('manifest.json');
    for (const name of [
      'project-summary.md',
      'architecture.md',
      'graph.json',
      'features.json',
      'ownership.json',
      'contracts.json',
      'test-map.json',
      'changes.json',
    ]) {
      const text = await read(name);
      expect(text).not.toContain(root);
      expect(text).not.toContain('secret-A');
    }
    expect(await run('check')).toBe(0);
    expect((await refreshProjectSummary(root)).status).toBe('current');
    expect(await read('manifest.json')).toBe(first);
    await writeFile(join(root, 'pricing.ts'), "export const price = 'secret-B';");
    await unlink(join(root, 'order.test.ts'));
    await writeFile(join(root, 'receipt.ts'), "import './pricing';");
    expect(await run('check')).toBe(1);
    expect(await run('refresh')).toBe(0);
    expect(JSON.parse(await read('changes.json'))).toMatchObject({
      added: ['file/receipt.ts'],
      removed: ['file/order.test.ts'],
      changed: ['file/pricing.ts'],
    });
    expect(await run('check')).toBe(0);
    await mkdir(join(root, '.srijika/.summary.pending'));
    await expect(run('refresh')).rejects.toThrow('Interrupted');
    await rm(join(root, '.srijika/.summary.pending'), { recursive: true });
    await writeFile(join(out, 'graph.json'), 'handwritten');
    await expect(run('refresh')).rejects.toThrow('conflict');
    expect(await read('graph.json')).toBe('handwritten');
    expect(await readFile(join(root, '.srijika/decisions.md'), 'utf8')).toBe('Keep this decision.');
  } finally {
    log.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});
