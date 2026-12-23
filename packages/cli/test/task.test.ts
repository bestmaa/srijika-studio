import {
  mkdtemp,
  realpath,
  rm,
  writeFile,
  readFile,
  readdir,
  mkdir,
  symlink,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect, onTestFinished, vi } from 'vitest';
import { createServiceWorkspace } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';
import { listDecisions, saveDecision } from '../src/project-memory.js';

async function setup() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'task-test-')));
  const project = join(base, 'shop');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('XDG_STATE_HOME', base);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    log.mockRestore();
    await rm(base, { recursive: true, force: true });
  });
  async function cli(...args: string[]) {
    log.mockClear();
    expect(await runSrijikaCli([...args, '--json'])).toBe(0);
    return JSON.parse(String(log.mock.lastCall?.[0])) as Record<string, unknown>;
  }
  return { base, project, cli };
}

it('stores only explicit decisions outside the project, filters by scope and detects edits', async () => {
  const { project, base, cli } = await setup();
  await createServiceWorkspace(project, 'sqlite', ['seller']);
  const flags = ['--project', project];
  const before = await readdir(project, { recursive: true });
  expect(await cli('memory', 'list', ...flags)).toEqual([]);
  const args = ['memory', 'save', 'orders', ...flags, '--note'];
  const note = 'Keep order numbers stable across imports.';
  await expect(cli(...args, 'password=hidden')).rejects.toThrow(/credentials/);
  await expect(cli(...args, 'x'.repeat(501))).rejects.toThrow(/500/);
  const saved = await cli(...args, note);
  expect(await cli(...args, note)).toEqual(saved);
  expect(await cli('memory', 'list', 'resource:orders', ...flags)).toMatchObject([
    { note, stale: false },
  ]);
  expect(JSON.stringify(await cli('task', 'orders', ...flags))).not.toContain(note);
  expect(
    JSON.stringify(await cli('task', 'orders/field/note', ...flags, '--memory')),
  ).not.toContain(note);
  expect(JSON.stringify(await cli('task', 'orders', ...flags, '--memory'))).toContain(note);
  expect(await readdir(project, { recursive: true })).toEqual(before);
  const other = join(base, 'different');
  await mkdir(other);
  expect(await listDecisions(other)).toEqual([]);
  await writeFile(join(project, 'apps/seller/app/New.test.ts'), "import './page';");
  expect(await cli('memory', 'list', ...flags)).toMatchObject([{ stale: true }]);
  await expect(cli('memory', 'forget', '../bad', ...flags)).rejects.toThrow(/full decision ID/);
  await cli('memory', 'forget', String(saved['id']), ...flags);
  expect(await listDecisions(project)).toEqual([]);
});

it.skipIf(process.platform === 'win32')('refuses a linked decision directory', async () => {
  const { project, base } = await setup();
  await mkdir(project);
  await symlink(project, join(base, '.srijika-memory-v1'));
  await expect(listDecisions(project)).rejects.toThrow();
});

it('retrieves saved selectors after removal and reports an unknown revision for a broken graph', async () => {
  const { project, cli } = await setup();
  await createServiceWorkspace(project, 'sqlite', ['seller']);
  const flags = ['--project', project];
  const file = 'apps/seller/app/extra.test.ts';
  const note = 'Keep this test independent of the network.';
  await writeFile(join(project, file), '// local test\n');
  const saved = await cli('memory', 'save', file, '--note', note, ...flags);
  const selector = String(saved['selector']);
  await rm(join(project, file));
  expect(await cli('memory', 'list', selector, ...flags)).toMatchObject([{ note, stale: true }]);
  await writeFile(
    join(project, 'apps/api/src/features/orders/orders.resource.ts'),
    'invalid resource',
  );
  expect(await cli('memory', 'list', ...flags)).toMatchObject([{ note, stale: null }]);
  expect(await cli('memory', 'list', selector, ...flags)).toMatchObject([{ note, stale: null }]);
  await expect(cli('memory', 'list', file, ...flags)).rejects.toThrow(/exact saved selector/);
  await cli('memory', 'forget', String(saved['id']), ...flags);
  expect(await cli('memory', 'list', ...flags)).toEqual([]);
});

it('lists no decisions when the configured state directory does not exist', async () => {
  const { base, project, cli } = await setup();
  await createServiceWorkspace(project, 'sqlite', ['seller']);
  vi.stubEnv('XDG_STATE_HOME', join(base, 'missing-state-directory'));
  expect(await cli('memory', 'list', '--project', project)).toEqual([]);
  await expect(
    cli('memory', 'save', 'orders', '--project', project, '--note', 'Use a stable identifier.'),
  ).rejects.toThrow(/Create the local state directory/);
  expect(await readdir(base)).toEqual(['shop']);
});

it('serializes concurrent writes at the decision capacity limit', async () => {
  const { project } = await setup();
  await mkdir(project);
  const row = { selector: 'orders', revision: 'a'.repeat(64), note: 'Use a stable ID.' };
  const first = await saveDecision(project, row);
  for (let i = 1; i < 31; i++) await saveDecision(project, { ...row, note: `Review item ${i}.` });
  const outcomes = await Promise.allSettled(
    [31, 32, 33].map((i) => saveDecision(project, { ...row, note: `Review item ${i}.` })),
  );
  expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
  expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(2);
  expect(await listDecisions(project)).toHaveLength(32);
  expect(await saveDecision(project, row)).toBe(first);
});

it('writes matching profiles at the service root and refuses unknown profiles', async () => {
  const { project, cli } = await setup();
  const args = ['backend', 'workspace', 'create', project, '--database', 'sqlite', '--mcp-profile'];
  await expect(cli(...args, 'unknown')).rejects.toThrow(/mcp-profile/);
  await cli(...args, 'discover');
  for (const name of ['.vscode/mcp.json', '.mcp.json']) {
    const config = await readFile(join(project, name), 'utf8');
    expect(config).toContain('backend,code');
    expect(config).toContain('discover');
  }
});

it('supports standalone Python tasks and decisions without a managed API tree', async () => {
  const { base, project, cli } = await setup();
  await mkdir(join(project, 'src'), { recursive: true });
  await writeFile(join(project, 'srijika.python.json'), JSON.stringify({ version: 1 }));
  await writeFile(join(project, 'src/main.py'), 'def run():\n    pass\n');
  const file = 'src/main.py';
  const flags = ['--project', project, '--target', 'python'];
  const choice = ['--project', base, '--app', 'shop'];
  const task = await cli('task', file, ...flags);
  expect(task).toMatchObject({ target: { file } });
  expect(await cli('task', file, ...choice)).toEqual(task);
  await expect(cli('context', file, ...choice)).rejects.toThrow(
    /source-only backend.*srijika task/,
  );
  const note = 'Keep this service independent of the database.';
  const saved = await cli('memory', 'save', file, '--note', note, ...flags);
  expect(await cli('memory', 'list', file, ...choice)).toMatchObject([{ note, stale: false }]);
  expect(JSON.stringify(await cli('task', file, '--memory', ...flags))).toContain(note);
  await cli('memory', 'forget', String(saved['id']), ...choice);
  expect(await cli('memory', 'list', ...flags)).toEqual([]);
});
