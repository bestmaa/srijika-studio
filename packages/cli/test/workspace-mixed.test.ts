import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { writeSrijikaProject } from '@srijika/project-scaffold';
import { createServiceWorkspace, type MixedApp } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const pair: MixedApp[] = [
  { root: 'api', kind: 'api', id: 'api' },
  { root: 'web', kind: 'react', id: 'web' },
];

async function fixture() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'mixed-check-')));
  onTestFinished(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'apps');
  const file = (path: string, text: string) => writeFile(join(root, path), text);
  const registry = (apps: MixedApp[]) =>
    file('srijika.workspace.json', JSON.stringify({ version: 3, apps }));
  await mkdir(join(root, 'api/src'), { recursive: true });
  await file('api/srijika.rust.json', '{"version":1,"cfg":[],"edges":[]}');
  await file('api/Cargo.toml', '[package]\nname="orders"\nversion="0.1.0"\nedition="2021"\n');
  await file('api/src/lib.rs', 'pub fn amount() -> i32 { 42 }');
  await writeSrijikaProject(join(root, 'web'), {
    projectName: 'test-web',
    displayName: 'Test web',
  });
  await registry(pair);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const run = async (operation: string, ...extra: string[]) => {
    log.mockClear();
    const code = await runSrijikaCli(['workspace', operation, root, '--json', ...extra]);
    expect(log).toHaveBeenCalledTimes(1);
    const data: unknown = JSON.parse(String(log.mock.lastCall?.[0]));
    return { code, data };
  };
  return { parent, root, file, registry, run, log };
}

it('inspects and checks the same Rust and React registry as discovery, sync and graph', async () => {
  const { root, run, log, file } = await fixture();
  expect(await run('discover')).toMatchObject({ code: 0, data: { source: 'mixed', apps: pair } });
  expect(await run('sync')).toMatchObject({ code: 0, data: { conflicts: [], changedFiles: [] } });
  expect(await run('graph')).toMatchObject({ code: 0 });
  expect(await run('inspect')).toMatchObject({
    code: 0,
    data: { source: 'mixed', version: 3, apps: pair },
  });
  expect(await run('check')).toMatchObject({
    code: 0,
    data: {
      status: 'passed',
      apps: [
        { id: 'api', checks: ['rust architecture'], checkedFiles: 1 },
        { id: 'web', checks: ['ownership', 'visual'] },
      ],
    },
  });
  await file(
    'api/src/lib.rs',
    Array.from({ length: 29 }, (_, i) => 'pub const V' + i + ': u32 = 0;').join('\n'),
  );
  expect(await run('check')).toMatchObject({
    code: 1,
    data: {
      status: 'failed',
      apps: [
        { id: 'api', diagnostics: [expect.stringContaining('backend/line-limit')] },
        { id: 'web', status: 'passed' },
      ],
    },
  });
  expect(await run('check', '--project-id', 'web')).toMatchObject({
    code: 0,
    data: { apps: [{ id: 'web' }] },
  });
  const ui = 'web/src/features/home/Home.ui.tsx';
  await file(
    ui,
    (await readFile(join(root, ui), 'utf8')) + '\nexport function ExtraUI(){return <main/>;}',
  );
  const failingWeb = await run('check', '--project-id', 'web');
  expect(failingWeb.code).toBe(1);
  expect(JSON.stringify(failingWeb.data)).toContain('SRIJIKA1002');
  log.mockClear();
  expect(await runSrijikaCli(['workspace', 'check', root])).toBe(1);
  const text = log.mock.calls.flat().join('\n');
  expect(text).toContain('backend/line-limit');
  expect(text).toContain('SRIJIKA1002');
}, 30000);

it('validates all boundaries before selection and reports invalid IDs as JSON', async () => {
  const { run, registry } = await fixture();
  expect(await run('inspect', '--project-id', 'absent')).toMatchObject({
    code: 1,
    data: { diagnostics: [expect.stringContaining('Unknown mixed')] },
  });
  await registry([...pair, { id: 'unsafe', root: '../outside', kind: 'package' }]);
  for (const operation of ['inspect', 'check'])
    expect(await run(operation, '--project-id', 'api')).toMatchObject({
      code: 1,
      data: { status: 'failed' },
    });
});

it('keeps mounts and nested service members, checks browser roots and never runs package scripts', async () => {
  const { root, file, registry, run, log } = await fixture();
  await createServiceWorkspace(join(root, 'orders'), 'sqlite', []);
  await mkdir(join(root, 'shared'));
  await file('shared/package.json', '{"scripts":{"typecheck":"exit 1","build":"exit 1"}}');
  expect(await runSrijikaCli(['create', join(root, 'game'), '--template', 'vanilla'])).toBe(0);
  await registry([
    { id: 'game', kind: 'browser', root: 'game' },
    {
      id: 'orders',
      kind: 'service',
      root: 'orders',
      mount: '/sales',
      editor: { label: 'Private label' },
    },
    { id: 'shared', kind: 'package', root: 'shared' },
  ]);
  const selection = await run('inspect', '--project-id', 'orders');
  expect(selection).toMatchObject({
    code: 0,
    data: { apps: [{ id: 'orders', mount: '/sales', members: [{ id: 'api' }] }] },
  });
  expect(JSON.stringify(selection)).not.toContain('Private label');
  expect(await runSrijikaCli(['workspace', 'inspect', root, '--project-id', 'orders'])).toBe(0);
  expect(log.mock.lastCall?.[0]).toContain('/sales');
  expect(await run('check')).toMatchObject({
    code: 0,
    data: {
      apps: [
        { id: 'game', checks: ['browser'] },
        { id: 'orders', status: 'passed' },
        { id: 'shared', checks: ['package marker'] },
      ],
    },
  });
}, 30000);
