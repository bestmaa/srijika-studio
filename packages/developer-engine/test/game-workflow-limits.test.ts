import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { inspectBrowser, manifest, profile } from '../src/browser/check.js';
import { previewLimits } from '../src/browser/preview.js';
import { reviewLevelBatch } from '../src/game-workflow/index.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import type { GameLevel } from '../src/game-rules/index.js';

const first: GameLevel = {
  id: 'harbor',
  width: 3,
  height: 2,
  start: 0,
  goal: 5,
  lights: [1],
  walls: [],
  entities: [],
  mechanics: ['collect'],
  movement: 'orthogonal',
  next: null,
};
const batch = { levels: [{ ...first, id: 'dusk', lights: [4] }], layoutOnly: true };
async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-browser-bounds-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'public/src'), { recursive: true });
  await writeFile(
    join(root, 'srijika.browser.json'),
    JSON.stringify({ version: 1, levels: 'grid-v2' }),
  );
  await writeFile(join(root, manifest), JSON.stringify({ version: 2, levels: [first] }));
  await writeFile(join(root, 'public/src/main.js'), 'export {};');
  await writeFile(
    join(root, 'public/index.html'),
    '<script type="module" src="./src/main.js"></script>',
  );
  const fs = await SrijikaProjectFileSystem.open(root);
  return { root, fs, config: await profile(fs) };
}

it('counts only the resulting nested files, accounting for deletes and replacements', async () => {
  const { fs, config } = await project();
  const original = await fs.walkFiles(['public'], { maximumFiles: 2500 });
  const unrelated = Array.from({ length: 2500 - original.length }, (_, i) => ({
    relativePath: 'public/' + i + '.png',
    absolutePath: fs.resolve('public/' + i + '.png'),
  }));
  vi.spyOn(fs, 'walkFiles').mockResolvedValue([...original, ...unrelated]);
  const preview = new Map<string, string | null>([['public/assets/dusk.json', '{}']]);
  await expect(inspectBrowser(fs, config, { preview })).rejects.toThrow(/2500-file/);
  preview.set('public/0.png', null);
  preview.set(
    'public/index.html',
    '<div></div><script type="module" src="./src/main.js"></script>',
  );
  expect((await inspectBrowser(fs, config, { preview })).diagnostics).toEqual([]);
});

it('reserves root recovery entries, unique directories and aggregate walker entries', async () => {
  const { fs } = await project();
  const overlay = new Map([
    ['public/extra/a.js', ''],
    ['public/extra/b.js', ''],
    ['tests/slots/c.js', ''],
    ['srijika.levels.last.json', '{}'],
  ]);
  await expect(previewLimits(fs, 2499, overlay)).rejects.toThrow(/entry limit/);
  expect(await previewLimits(fs, 2498, overlay)).toEqual({
    maximumDirectories: 2497,
    maximumEntries: 19995,
  });
});

it('applies source limits in UTF-8 bytes before accepting an overlay', async () => {
  const { fs, config } = await project();
  const preview = new Map([['public/assets/dusk.json', 'é'.repeat(131073)]]);
  await expect(inspectBrowser(fs, config, { preview })).rejects.toThrow(/262144-byte/);
});

it('refuses a batch that would exceed the next disk scan budget, leaving the current board intact', async () => {
  const { root, fs, config } = await project();
  const before = await readFile(join(root, manifest), 'utf8');
  const size = 262144;
  const padding = ' '.repeat(size);
  for (let i = 0; i < 64; i++)
    await writeFile(
      join(root, 'public', i + '.css'),
      i === 63 ? padding.slice(0, size - 300) : padding,
    );
  expect((await inspectBrowser(fs, config)).diagnostics).toEqual([]);
  await expect(reviewLevelBatch(root, batch)).rejects.toThrow(/16 MiB|read limit/);
  expect(await readFile(join(root, manifest), 'utf8')).toBe(before);
  expect(await fs.isRegularFile('srijika.levels.last.json')).toBe(false);
});

it('retains manual changes with recovery guidance and allows another preview after archiving the receipt', async () => {
  const { root } = await project();
  const plan = await reviewLevelBatch(root, batch);
  await reviewLevelBatch(root, batch, plan.planId);
  const edited = (await readFile(join(root, manifest), 'utf8')) + '\n';
  await writeFile(join(root, manifest), edited);
  const another = { ...batch, levels: [{ ...first, id: 'dawn' }] };
  await expect(reviewLevelBatch(root, another)).rejects.toThrow(
    /move srijika.levels.last.json outside/,
  );
  await expect(reviewLevelBatch(root, { undo: true })).rejects.toThrow(
    /move srijika.levels.last.json outside/,
  );
  expect(await readFile(join(root, manifest), 'utf8')).toBe(edited);
  await rm(join(root, 'srijika.levels.last.json'));
  expect((await reviewLevelBatch(root, another)).applied).toBe(false);
});
