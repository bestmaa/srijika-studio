import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { MixedApp } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const web: MixedApp = { id: 'web', kind: 'react', root: 'web' };
const api: MixedApp = { id: 'api', kind: 'api', root: 'api' };
const config = JSON.stringify({
  compilerOptions: {
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    skipLibCheck: true,
    jsx: 'preserve',
    types: [],
    lib: ['es5'],
  },
  include: ['src'],
});

async function fixture() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'mixed-strict-')));
  const root = join(parent, 'apps');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.stubEnv('XDG_CACHE_HOME', parent);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    log.mockRestore();
    await rm(parent, { recursive: true, force: true });
  });
  async function save(path: string, text: string) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  const registry = (apps: MixedApp[]) =>
    save('srijika.workspace.json', JSON.stringify({ version: 3, apps }));
  await save(
    'web/srijika.config.json',
    '{"sourceOfTruth":"tsx","entry":"src/features/home/Home.ui.tsx"}',
  );
  await save('web/package.json', '{"name":"test-web","dependencies":{"vite":"8.0.0"}}');
  await save('web/tsconfig.json', config);
  await save(
    'web/src/global.d.ts',
    'declare namespace JSX { interface IntrinsicElements { main: { title: string } } }',
  );
  await save(
    'web/src/features/home/Home.ui.tsx',
    [
      '// Heading',
      '',
      'export interface HomeUIProps { title: string; }',
      'export function HomeUI(props: HomeUIProps) {',
      '  return <main title={props.title}>Hello</main>;',
      '}',
    ].join('\n'),
  );
  await save(
    'web/src/features/home/Home.connector.tsx',
    "import { HomeUI } from './Home.ui';\nexport function HomeConnector(){return <HomeUI title='Hello'/>;}\n",
  );
  async function run(...flags: string[]) {
    log.mockClear();
    const code = await runSrijikaCli(['workspace', 'check', root, '--strict', '--json', ...flags]);
    expect(log).toHaveBeenCalledTimes(1);
    const data = JSON.parse(String(log.mock.lastCall?.[0])) as {
      passed: boolean;
      layers: { app: string; layer: string; status: string; details: string[] }[];
    };
    expect(code).toBe(data.passed ? 0 : 1);
    return data;
  }
  return { root, save, registry, run, log };
}

it.each([1, 3])(
  'enforces typed coverage while preserving optional UI budgets for version %i',
  async (version) => {
    const { save, registry, run } = await fixture();
    if (version === 3) await registry([web]);
    else {
      await save('package.json', '{"private":true,"packageManager":"npm"}');
      await save('package-lock.json', '{}');
      await save(
        'srijika.workspace.json',
        JSON.stringify({
          version: 1,
          packageManager: 'npm',
          projects: [{ id: 'web', root: 'web', framework: 'vite', testPort: 5060 }],
        }),
      );
    }
    const initial = await run('--ui-max-lines', '4');
    expect(initial, JSON.stringify(initial)).toMatchObject({ passed: true });
    expect(JSON.stringify(await run('--ui-max-lines', '3'))).toContain('exceeds the UI limit');
    expect((await run('--ui-max-lines', '0')).passed).toBe(false);
    await save('web/src/demo.ts', '// @ts-nocheck\nexport const count: number = "bad";');
    for (const flags of [[], ['--incremental']]) {
      const result = await run(...flags);
      expect(result.passed).toBe(false);
      expect(JSON.stringify(result)).toContain('Remove @ts-nocheck');
    }
    await save('web/src/demo.ts', '// @ts-nocheck\n// @ts-check\nexport const count: number = 2;');
    await save('web/omitted.ts', 'export const count = 1;');
    expect(JSON.stringify(await run())).toContain('Outside tsconfig.json');
  },
  30000,
);

it('checks declared dependencies, exposes missing prerequisites and keeps other roots separate', async () => {
  const { registry, run, save } = await fixture();
  await save('shared/package.json', '{"scripts":{"typecheck":"exit 0"}}');
  await save('unrelated/package.json', '{}');
  await registry([
    { ...web, dependsOn: ['shared'] },
    { id: 'shared', root: 'shared', kind: 'package' },
    { id: 'unrelated', root: 'unrelated', kind: 'package' },
  ]);
  const args = ['--project-id', 'web'];
  const missing = await run(...args);
  expect(missing).toMatchObject({
    passed: false,
    coverage: [
      { app: 'web', passed: 2 },
      { app: 'shared', missing: 1 },
      { app: 'unrelated', skipped: 1 },
    ],
  });
  await save('shared/tsconfig.json', config);
  await save('shared/src/lib.ts', 'export const sum:number = 0;');
  expect((await run(...args)).passed).toBe(true);
  await save('shared/src/lib.ts', 'export const sum:number = "bad";');
  const invalid = await run(...args, '--incremental');
  expect(invalid.passed).toBe(false);
  expect(JSON.stringify(invalid.layers)).toContain('TS2322');
}, 30000);

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1')(
  'checks a Rust and React registry, including Cargo targets missing from source scans',
  async () => {
    const { registry, run, save } = await fixture();
    await registry([api, web]);
    await save('api/srijika.rust.json', '{"version":1}');
    await save('api/src/lib.rs', 'pub fn amount()->i32{42}');
    await save('api/Cargo.toml', '[package]\nname="amount"\nversion="0.1.0"\nedition="2021"\n');
    await save(
      'api/Cargo.lock',
      'version = 3\n\n[[package]]\nname = "amount"\nversion = "0.1.0"\n',
    );
    expect(await run()).toMatchObject({
      passed: true,
      coverage: [
        { app: 'api', passed: 3, skipped: 1 },
        { app: 'web', passed: 2 },
      ],
    });
    await save('api/examples/wide.rs', 'fn main(){\n' + 'let _ = 1;\n'.repeat(28) + '}\n');
    for (const flags of [[], ['--incremental']]) {
      const result = await run(...flags);
      expect(result.passed).toBe(false);
      expect(JSON.stringify(result)).toContain('examples/wide.rs is outside the architecture scan');
    }
    expect((await run('--project-id', 'web')).passed).toBe(true);
    await save('api/src/lib.rs', 'pub fn amount()->i32{"wrong"}');
    expect((await run()).layers.find((l) => l.layer === 'rust')?.status).toBe('failed');
  },
  120000,
);

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1')(
  'checks the active Go files even when a build constraint is absent from the saved tags',
  async () => {
    const { registry, save, run } = await fixture();
    await registry([api]);
    await save('api/srijika.go.json', '{"version":1}');
    await save('api/go.mod', 'module example.org/app\n\ngo 1.22\n');
    await save('api/main.go', 'package app\nconst Count = 1\n');
    expect((await run()).passed).toBe(true);
    await save('api/helpers.go', '//go:build go1.22\n\npackage app\n' + 'const _ = 1\n'.repeat(28));
    for (const flags of [[], ['--incremental']]) {
      const result = await run(...flags);
      expect(result.passed).toBe(false);
      expect(JSON.stringify(result)).toContain('helpers.go is outside the architecture scan');
    }
    await save('api/srijika.go.json', '{"version":1,"tags":["go1.22"]}');
    const reported = await run();
    expect(reported.passed).toBe(false);
    expect(JSON.stringify(reported)).toContain('backend/line-limit');
    expect(reported.layers.find((l) => l.layer === 'Go file coverage')?.status).toBe('passed');
  },
  120000,
);

it('reports nested service and browser layers separately and keeps unselected private roots out of output', async () => {
  const { root, save, registry, run, log } = await fixture();
  expect(
    await runSrijikaCli([
      'backend',
      'workspace',
      'create',
      join(root, 'orders'),
      '--target',
      'typescript',
      '--mode',
      'architecture-only',
      '--strict',
    ]),
  ).toBe(0);
  expect(await runSrijikaCli(['create', join(root, 'game'), '--template', 'vanilla'])).toBe(0);
  await save('restricted/package.json', '{}');
  await registry([
    { ...web, dependsOn: ['orders'] },
    {
      id: 'orders',
      root: 'orders',
      kind: 'service',
      mount: '/warehouse',
      owner: 'stock',
      contractVersion: '1.0.3',
      dependsOn: ['game'],
    },
    { id: 'game', kind: 'browser', root: 'game' },
    { id: 'private', kind: 'package', root: 'restricted' },
  ]);
  await save('srijika.disclosure.json', '{"version":1,"excludePaths":["restricted"]}');
  expect(
    await runSrijikaCli(['workspace', 'inspect', root, '--project-id', 'orders', '--json']),
  ).toBe(0);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    apps: [{ id: 'orders', owner: 'stock', contractVersion: '1.0.3', dependsOn: ['game'] }],
  });
  const result = await run('--project-id', 'web');
  expect(result, JSON.stringify(result)).toMatchObject({ passed: true });
  expect(
    result.layers.find((l) => l.app === 'orders::api' && l.layer === 'typescript')?.status,
  ).toBe('passed');
  expect(result.layers.find((l) => l.app === 'game')?.layer).toBe('browser and checkJs');
  expect(JSON.stringify(result)).not.toContain('private');
  expect((await run()).passed).toBe(false);
}, 30000);

it('rejects browser modules that disable JavaScript checks in strict mode', async () => {
  const { root, registry, run, save } = await fixture();
  expect(await runSrijikaCli(['create', join(root, 'game'), '--template', 'vanilla'])).toBe(0);
  await registry([{ id: 'game', kind: 'browser', root: 'game' }]);
  const path = 'game/public/src/main.js';
  const source = await readFile(join(root, path), 'utf8');
  await save(path, 'const example = "@ts-nocheck";\n' + source);
  expect((await run()).passed).toBe(true);
  await save(path, '// @ts-nocheck\n/** @type {number} */\nconst invalid = "wrong";\n' + source);
  const result = await run();
  expect(result.passed).toBe(false);
  expect(result.layers[0]?.details).toContain(
    'public/src/main.js:1 Remove @ts-nocheck to verify this module.',
  );
}, 30000);
