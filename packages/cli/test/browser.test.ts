import { createHash } from 'node:crypto';
import { writeSrijikaProject } from '@srijika/project-scaffold';
import { inspectBrowserProject, checkSrijikaArchitecture } from '@srijika/developer-engine';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import {
  validateBrowserFiles as validate,
  browserManifest as manifest,
  readBrowserLevels as readLevels,
  parseBrowserProfile as parseProfile,
} from '@srijika/developer-engine';
import * as templates from '../src/browser/templates.js';
const { browserFiles } = templates;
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
  const result = validate(files, parseProfile(files.get('srijika.browser.json') ?? ''));
  expect(result.diagnostics.map((d) => d.message).join('\n')).toMatch(/Private owner import/);
  for (const text of ['Missing module', 'Circular', 'inline JavaScript', 'Expression expected'])
    expect(result.diagnostics.some((d) => d.message.includes(text))).toBe(true);
});

it('limits all source files to 28 physical lines and verifies third-party exceptions', () => {
  const files = new Map(Object.entries(browserFiles('phaser')));
  files.set('public/src/features/trail/new.js', '\n'.repeat(29));
  files.set('public/vendor/phaser.min.js', 'const replacement = 1;');
  const issues = validate(files, parseProfile(files.get('srijika.browser.json') ?? '')).diagnostics;
  expect(issues).toHaveLength(2);
  expect(issues[0]).toMatchObject({ line: 29, file: 'public/src/features/trail/new.js' });
  expect(issues[1]?.message).toMatch(/vendor content/);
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

it('resolves application-selected packages, subpaths, import maps and local modules together', () => {
  const files = new Map(Object.entries(browserFiles('vanilla')));
  const config = parseProfile('{"version":1}');
  files.set(
    'package.json',
    JSON.stringify({ dependencies: { '@example/render': '1.0.0', 'date-fns': '4.0.0' } }),
  );
  files.set(
    'public/index.html',
    '<script type="importmap">{"imports":{"paint":"./src/features/lantern/lantern.js","models/":"https://example.org/shapes/"}}</script><script type="module" src="./src/main.js"></script>',
  );
  files.set(
    'public/src/main.js',
    [
      "import 'paint';",
      "import '@example/render/webgl';",
      "import 'date-fns';",
      "export * from 'models/sphere.js';",
      "import('https://example.org/plot.js');",
    ].join('\n'),
  );
  const result = validate(files, config);
  expect(result.diagnostics).toEqual([]);
  expect(result.imports['public/src/main.js']).toEqual([
    'public/src/features/lantern/lantern.js',
    'npm:@example/render/webgl',
    'npm:date-fns',
    'https://example.org/shapes/sphere.js',
    'https://example.org/plot.js',
  ]);
  files.set('public/src/main.js', "import 'missing';");
  expect(validate(files, config).diagnostics[0]?.message).toContain('missing');
});

it('resolves local third-party distributions by digest without adding an engine', () => {
  const files = new Map(Object.entries(browserFiles('vanilla')));
  const vendor = 'public/vendor/charts.js';
  const code = '// chart\n'.repeat(32);
  const config = parseProfile(
    JSON.stringify({
      version: 1,
      vendor: { [vendor]: createHash('sha256').update(code).digest('hex') },
    }),
  );
  files.set(vendor, code);
  files.set('public/src/main.js', "import '../vendor/charts.js';");
  expect(validate(files, config).diagnostics).toEqual([]);
  files.set(vendor, code + '// changed');
  expect(validate(files, config).diagnostics[0]?.message).toContain('vendor content');
  expect(() => parseProfile('{"version":1,"vendor":{"public/src/main.js":"abc"}}')).toThrow();
});

it('accepts owned JavaScript in React but retains visual and ownership boundaries', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'mixed-'));
  roots.push(parent);
  const root = join(parent, 'site');
  await writeSrijikaProject(root, { projectName: 'mixed-owner', displayName: 'Mixed owner' });
  const home = join(root, 'src/features/home');
  const js = join(home, 'js');
  await mkdir(js);
  const path = join(js, 'format.js');
  const original = await readFile(join(home, 'Home.ui.tsx'), 'utf8');
  const connector = join(home, 'Home.connector.tsx');
  await writeFile(connector, "import './js/format.js';\n" + (await readFile(connector, 'utf8')));
  await writeFile(path, "import 'chart.js';\n" + '// detail\r\n'.repeat(27));
  expect(await runSrijikaCli(['check', '--code', root])).toBe(0);
  await writeFile(path, '// detail\n'.repeat(29));
  const errors = (await checkSrijikaArchitecture(root)).diagnostics;
  expect(errors.some((d) => d.span.line === 29 && d.message.includes('28 lines'))).toBe(true);
  await writeFile(path, "export const message = 'ok';");
  await writeFile(join(home, 'Home.ui.tsx'), "import './js/format.js';\n" + original);
  expect(await runSrijikaCli(['check', root, '--code'])).toBe(1);
  await writeFile(join(home, 'Home.ui.tsx'), original);
  await writeFile(path, "import '../../other/js/private.js';");
  await mkdir(join(root, 'src/features/other/js'), { recursive: true });
  await writeFile(join(root, 'src/features/other/js/private.js'), 'export {};');
  expect(
    (await checkSrijikaArchitecture(root)).diagnostics.some((d) =>
      d.fileName.endsWith('format.js'),
    ),
  ).toBe(true);
});

it('reads previous starter markers and enables grid levels independently of the renderer', async () => {
  for (const template of ['vanilla', 'three', 'phaser'] as const) {
    expect(parseProfile(JSON.stringify({ version: 1, template }))).toEqual(
      parseProfile(browserFiles(template)['srijika.browser.json'] ?? ''),
    );
  }
  const root = await project('vanilla');
  const args = ['add', 'level', 'dawn', '--project', root];
  await expect(runSrijikaCli(args)).rejects.toThrow('grid-v1');
  await writeFile(
    join(root, 'srijika.browser.json'),
    JSON.stringify({ version: 1, levels: 'grid-v1' }),
  );
  await writeFile(
    join(root, manifest),
    JSON.stringify([{ id: 'start', start: 0, goal: 4, walls: [], lights: [2], next: null }]),
  );
  expect(await runSrijikaCli(args)).toBe(0);
  expect(await runSrijikaCli(['check', root])).toBe(0);
});

it.each(['three', 'phaser'] as const)(
  'tracks the deferred %s entry and catches a missing feature',
  (kind) => {
    const files = new Map(Object.entries(browserFiles(kind)));
    const config = parseProfile(files.get('srijika.browser.json') ?? '');
    const entry = validate(files, config).imports['public/src/main.js']?.[0] ?? '';
    expect(entry).toMatch(/^public\/src\/features\//);
    files.delete(entry);
    expect(
      validate(files, config).diagnostics.some((d) => d.message === 'Missing module ' + entry),
    ).toBe(true);
  },
);

it('reads DOM entry points, events and assets without executing scripts', async () => {
  const root = await project('vanilla');
  const report = await inspectBrowserProject(root);
  expect(report.edges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: 'public/index.html',
        kind: 'entry',
        to: 'public/src/main.js',
      }),
      expect.objectContaining({ kind: 'asset', to: 'public/style.css' }),
      expect.objectContaining({ kind: 'event', to: 'event:click' }),
    ]),
  );
  const path = join(root, 'public/src/features/lantern/logo.js');
  await writeFile(
    path,
    "throw new Error('Do not execute');\nnew URL('./logo.svg', import.meta.url);",
  );
  const missing = await inspectBrowserProject(root);
  expect(missing.diagnostics[0]?.message).toMatch(/Missing.*logo/);
  expect(missing.diagnostics).toEqual([
    expect.objectContaining({
      line: 2,
      owner: 'features/lantern',
    }),
  ]);
  await writeFile(join(root, 'public/src/features/lantern/logo.svg'), '<svg/>');
  const current = await inspectBrowserProject(root);
  expect(current.diagnostics).toEqual([]);
  expect(current.revision).not.toEqual(report.revision);
  expect(current.revision).toBe((await inspectBrowserProject(root)).revision);
  await writeFile(
    join(root, 'public/style.css'),
    "p { background:url('../../application/other.png'); }",
  );
  expect((await inspectBrowserProject(root)).diagnostics[0]?.message).toMatch(/out-of-project/);
  await writeFile(
    join(root, 'public/index.html'),
    '<script type="module" src="./src/features/lantern/logo.js"></script>',
  );
  expect(
    (await inspectBrowserProject(root)).diagnostics.some((d) =>
      d.message.includes('Start scripts'),
    ),
  ).toBe(true);
});

it('checks local JSDoc when enabled without changing the default profile', async () => {
  const root = await project('vanilla');
  expect(await runSrijikaCli(['check', root, '--check-js'])).toBe(0);
  await writeFile(
    join(root, 'public/src/features/lantern/input.js'),
    '/** @type {number} */\nexport const count = "one";',
  );
  expect((await inspectBrowserProject(root)).diagnostics).toEqual([]);
  await writeFile(join(root, 'srijika.browser.json'), '{"version":1,"checkJs":true}');
  const errors = (await inspectBrowserProject(root)).diagnostics;
  expect(errors.some((e) => e.line === 2 && e.message.includes('TS2322'))).toBe(true);
});

it('keeps adjacent apps separate and rejects a nested project root', async () => {
  const root = await project('vanilla');
  const sibling = join(root, '..', 'companion');
  expect(await runSrijikaCli(['create', sibling, '--template', 'vanilla'])).toBe(0);
  await writeFile(
    join(root, 'public/src/main.js'),
    "import '../../../companion/public/src/features/lantern/lantern.js';",
  );
  expect((await inspectBrowserProject(root)).diagnostics[0]?.message).toMatch(/Missing module/);
  expect((await inspectBrowserProject(sibling)).diagnostics).toEqual([]);
  await writeFile(join(root, 'public/srijika.config.json'), '{}');
  await expect(inspectBrowserProject(root)).rejects.toThrow(/Nested project/);
});

it('counts 27 to 29 lines consistently across line endings and reports the owner', () => {
  const files = new Map(Object.entries(browserFiles('vanilla')));
  const config = parseProfile('{"version":1}');
  const file = 'public/src/features/light/slots/night/parts/star/star.mjs';
  for (const lines of [27, 28, 29])
    for (const newline of ['\n', '\r\n'])
      for (const last of ['', newline]) {
        files.set(
          file,
          Array.from({ length: lines }, (_, i) => (i % 2 === 0 ? '// one' : '')).join(newline) +
            last,
        );
        const issues = validate(files, config).diagnostics;
        if (lines === 29)
          expect(issues).toEqual([
            expect.objectContaining({
              file,
              line: 29,
              owner: 'features/light/slots/night/parts/star',
            }),
          ]);
        else expect(issues).toEqual([]);
      }
  files.set(file, "import '../../../../../lantern/lantern.js';");
  expect(validate(files, config).diagnostics[0]?.message).toMatch(/Private owner/);
});

it('stops before the first write if a starter script grows beyond the limit', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'oversized-'));
  roots.push(parent);
  const root = join(parent, 'site');
  const files = browserFiles('vanilla');
  files['public/src/main.js'] = '// line\n'.repeat(29);
  const stub = vi.spyOn(templates, 'browserFiles').mockReturnValueOnce(files);
  try {
    await expect(runSrijikaCli(['create', root, '--template', 'vanilla'])).rejects.toThrow(
      /maximum 28/,
    );
    await expect(readFile(root)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    stub.mockRestore();
  }
});

it.each(['vanilla', 'three', 'phaser'])(
  'generates an optional %s production build and keeps the source checked',
  async (kind) => {
    const parent = await mkdtemp(join(tmpdir(), 'bundle-'));
    roots.push(parent);
    const root = join(parent, 'site');
    expect(await runSrijikaCli(['create', '--bundle', root, '--template', kind])).toBe(0);
    expect(await readFile(join(root, 'package.json'), 'utf8')).toContain('node tools/build.mjs');
    const dist = join(root, 'dist');
    await mkdir(dist);
    await writeFile(join(dist, 'compiled.js'), '// output\n'.repeat(60));
    expect(await runSrijikaCli(['check', root])).toBe(0);
    await writeFile(join(root, 'tools/build.mjs'), '// script\n'.repeat(29));
    expect((await inspectBrowserProject(root)).diagnostics[0]).toMatchObject({
      file: 'tools/build.mjs',
      line: 29,
    });
  },
);

it('resolves the local Three.js import map and defers the optional controls', () => {
  const files = new Map(Object.entries(browserFiles('three')));
  const config = parseProfile(files.get('srijika.browser.json') ?? '');
  const report = validate(files, config);
  expect(report.diagnostics).toEqual([]);
  expect(report.imports['public/src/features/sculpture/view.js']).toContain(
    'public/vendor/three.module.min.js',
  );
  expect(report.imports['public/src/features/sculpture/orbit.js']).toContain(
    'public/vendor/OrbitControls.js',
  );
  expect(files.get('public/src/features/sculpture/orbit.js')).toContain(
    "await import('three/addons/",
  );
  expect(files.get('public/index.html')).not.toContain('https://');
});

it('links a level to its slot, assets, next board and focused tests', async () => {
  const root = await project('phaser');
  const report = await inspectBrowserProject(root);
  expect(report.edges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: 'public/levels.json',
        to: 'level:harbor',
        kind: 'level',
        line: 3,
      }),
      expect.objectContaining({ from: 'level:harbor', to: 'level:summit', kind: 'next' }),
      expect.objectContaining({
        from: 'level:harbor',
        to: 'public/assets/harbor.json',
        kind: 'asset',
      }),
      expect.objectContaining({
        from: 'level:harbor',
        to: 'public/src/features/trail/slots/harbor/behavior.js',
        kind: 'behavior',
      }),
      expect.objectContaining({ from: 'tests/harbor.test.mjs', to: 'level:harbor', kind: 'test' }),
    ]),
  );
  const file = join(root, 'public/assets/harbor.json');
  await writeFile(file, 'not json');
  expect(
    (await inspectBrowserProject(root)).diagnostics.some((d) =>
      d.message.includes('Invalid JSON asset'),
    ),
  ).toBe(true);
  await rm(file);
  const result = await inspectBrowserProject(root);
  expect(result.diagnostics.some((d) => d.message.includes('Missing dependency for harbor'))).toBe(
    true,
  );
  const original = await readFile(join(root, manifest), 'utf8');
  await expect(runSrijikaCli(['add', 'level', 'dusk', '--project', root])).rejects.toThrow(
    'Resolve the project check',
  );
  expect(await readFile(join(root, manifest), 'utf8')).toBe(original);
});

it('rejects ambiguous saves, duplicate JSON keys, out-of-project assets and a private level behavior', () => {
  const text = browserFiles('phaser')[manifest] ?? '';
  expect(() => readLevels(text.replace('"id": "harbor"', '"id":"a","id":"harbor"'))).toThrow(
    'Duplicate level key',
  );
  const [first, second] = readLevels(text);
  if (!first || !second) throw new Error('Expected a complete sample.');
  const attempt = (change: Partial<typeof first>) =>
    readLevels(JSON.stringify([{ ...first, ...change }, second]));
  expect(() => attempt({ legacyIds: ['summit'] })).toThrow('conflicts');
  expect(() => attempt({ legacyIds: ['old', 'old'] })).toThrow('duplicate legacy');
  expect(() => attempt({ assets: ['assets/../bad.png'] })).toThrow('assets/');
  expect(() => attempt({ behavior: 'src/features/trail/slots/summit/behavior.js' })).toThrow(
    'slot for harbor',
  );
  expect(() => readLevels(JSON.stringify([{ ...first, next: undefined }, second]))).toThrow(
    'Missing next',
  );
  expect(
    readLevels(
      JSON.stringify([
        { ...second, next: first.id },
        { ...first, next: null },
      ]),
    ).map((l) => l.id),
  ).toEqual(['summit', 'harbor']);
});
