import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { validate, manifest } from '../src/browser/check.js';
import { readLevels } from '../src/browser/levels.js';
import { browserFiles } from '../src/browser/templates.js';
import { runSrijikaCli } from '../src/cli.js';

const roots: string[] = [];
async function project(kind: string) {
  const parent = await mkdtemp(join(tmpdir(), 'browser-'));
  roots.push(parent);
  const root = join(parent, 'site');
  expect(await runSrijikaCli(['create', root, '--template', kind])).toBe(0);
  return root;
}
afterEach(async () => {
  for (const parent of roots.splice(0)) await rm(parent, { recursive: true, force: true });
});

it.each(['vanilla', 'phaser', 'three'])(
  'scaffolds %s with native browser modules and preserves existing projects',
  async (kind) => {
    const root = await project(kind);
    expect(await runSrijikaCli(['check', root])).toBe(0);
    const home = await readFile(join(root, 'public/index.html'), 'utf8');
    expect(home).toContain('type="module"');
    expect(home).not.toMatch(/react|https?:/i);
    if (kind === 'vanilla')
      await expect(readFile(join(root, 'package.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(runSrijikaCli(['create', root, '--template', kind])).rejects.toThrow();
    expect(await readFile(join(root, 'public/index.html'), 'utf8')).toEqual(home);
  },
);

it('checks unreferenced parts and misplaced files, including CRLF and blank lines', async () => {
  const root = await project('vanilla');
  const part = join(root, 'public/src/features/lantern/slots/night/parts/star');
  await mkdir(part, { recursive: true });
  const source = Array.from({ length: 28 }, (_, i) => (i % 2 ? '// light' : '')).join('\r\n');
  const path = join(part, 'star.mjs');
  await writeFile(path, source + '\r\n');
  expect(await runSrijikaCli(['check', root])).toBe(0);
  await writeFile(path, source + '\r\n// extra');
  expect(await runSrijikaCli(['check', root])).toBe(1);
  await writeFile(path, source);
  await writeFile(join(root, 'external.js'), 'export {};');
  expect(await runSrijikaCli(['check', root])).toBe(1);
  await expect(runSrijikaCli(['check', root, '--visual'])).rejects.toThrow('visual surface');
});

it('rejects hidden code, private imports, missing dependencies and cycles', () => {
  const files = new Map(Object.entries(browserFiles('vanilla')));
  files.set(
    'public/src/features/cart/cart.js',
    "import '../lantern/lantern.js'; import './missing.js';",
  );
  files.set('public/src/features/lantern/b.js', "import './c.js';");
  files.set('public/src/features/lantern/c.js', "import './b.js';");
  files.set('public/index.html', '<script>alert(1)</script>');
  files.set('public/src/features/cart/logic.js', 'const x = ;');
  const result = validate(files, 'vanilla');
  expect(result.diagnostics.map((d) => d.message).join('\n')).toMatch(/Private owner import/);
  for (const text of ['Missing module', 'Circular', 'inline JavaScript', 'Expression expected'])
    expect(result.diagnostics.some((d) => d.message.includes(text))).toBe(true);
});

it('limits all source files to 28 physical lines and verifies third-party exceptions', () => {
  const files = new Map(Object.entries(browserFiles('phaser')));
  files.set('public/src/features/trail/new.js', '\n'.repeat(29));
  files.set('public/vendor/phaser.min.js', 'const replacement = 1;');
  const issues = validate(files, 'phaser').diagnostics;
  expect(issues).toHaveLength(2);
  expect(issues[0]).toMatchObject({ line: 29, file: 'public/src/features/trail/new.js' });
  expect(issues[1]?.message).toMatch(/engine content/);
});

it('previews and appends one playable level without replacing prior data', async () => {
  const root = await project('phaser');
  const args = ['add', 'level', 'twilight', '--project', root];
  const read = () => readFile(join(root, manifest), 'utf8');
  const before = await read();
  expect(await runSrijikaCli([...args, '--dry-run'])).toBe(0);
  expect(await read()).toBe(before);
  expect(await runSrijikaCli(args)).toBe(0);
  const after = await read();
  const levels = readLevels(after);
  expect(levels.map((l) => [l.id, l.next])).toEqual([
    ['harbor', 'summit'],
    ['summit', 'twilight'],
    ['twilight', null],
  ]);
  await expect(runSrijikaCli(args)).rejects.toThrow(/unique/);
  expect(await read()).toBe(after);
});

it('rejects broken progressions and disconnected layouts', () => {
  const levels = readLevels(browserFiles('phaser')[manifest] ?? '');
  const first = levels[0],
    second = levels[1];
  if (!first || !second) throw new Error('Missing example');
  const check = (change: Partial<typeof first>) =>
    readLevels(JSON.stringify([{ ...first, ...change }, second]));
  expect(() => check({ id: second.id })).toThrow(/duplicate/);
  expect(() => check({ next: first.id })).toThrow(/cycle/);
  expect(() => check({ next: 'gone' })).toThrow(/Missing next/);
  expect(() => check({ next: null })).toThrow(/Unreachable levels/);
  expect(() => check({ walls: [0, 6, 10] })).toThrow(/Unreachable light/);
  expect(() => check({ start: -1 })).toThrow(/distinct tiles/);
});
