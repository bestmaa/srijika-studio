import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { changeContext, verificationPlan } from '../../packages/developer-engine/src';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'change-context-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repository');
  const project = join(repo, 'nested shop');
  await mkdir(project, { recursive: true });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name)),
  );
  const git = async (...args: string[]) =>
    (
      await promisify(execFile)(
        'git',
        [
          '-c',
          'user.name=Fixture',
          '-c',
          'user.email=fixture@example.invalid',
          '-c',
          'core.autocrlf=false',
          ...args,
        ],
        { cwd: repo, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } },
      )
    ).stdout.trim();
  const save = async (file: string, text: string) => {
    const path = join(project, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  };
  const commit = async () => {
    await git('add', '.');
    await git('commit', '-qm', 'Update fixture');
    return git('rev-parse', 'HEAD');
  };
  await git('init', '-q', '--template=');
  await save(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'catalog', root: 'api', kind: 'api', owner: 'orders', mount: '/shop', dependsOn: [] },
        { id: 'store', root: 'web', kind: 'react', dependsOn: ['catalog'] },
      ],
    }),
  );
  await save('api/srijika.database.json', '{}');
  await save(
    'api/src/features/orders/orders.resource.ts',
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{list:{policy:'staff'}}} as const;",
  );
  await save('api/src/routes.ts', "app.get('/health', handler);");
  await save('web/srijika.config.json', '{}');
  await save('web/src/Store.tsx', "fetch('/shop/health');");
  await save('web/src/store.test.ts', "import './Store.js'; throw new Error('Do not execute');");
  await save('web/src/old name.ts', 'export const visible = 1;');
  await save('web/src/delete.ts', 'export const removed = true;');
  const first = await commit();
  return { root, repo, project, first, save, git, commit };
}

it('compares a first commit, the exact first parent and an explicitly chosen base in a nested project', async () => {
  const { first, project, git, save, commit, repo } = await fixture();
  const initial = await changeContext(project, { commit: 'HEAD' });
  expect(initial, JSON.stringify(initial)).toMatchObject({
    historyComplete: true,
    base: null,
    commit: first,
  });
  expect(initial.changes).toContainEqual({
    input: 'committed',
    file: 'web/src/old name.ts',
    status: 'A',
  });
  await save('api/src/routes.ts', "app.get('/status', handler);");
  await writeFile(join(repo, 'outside.ts'), 'Do not include this file.');
  const second = await commit();
  await save('api/src/routes.ts', "app.get('/other', handler);");
  const third = await commit();
  const selected = await changeContext(project, { commit: second });
  expect(selected, JSON.stringify(selected)).toMatchObject({
    base: first,
    commit: second,
    historyComplete: true,
    status: 'complete',
    changes: [{ input: 'committed', file: 'api/src/routes.ts', status: 'M' }],
    requiresFullVerification: true,
  });
  expect(selected.plan.changedOwners).toContainEqual({
    app: 'catalog',
    owner: 'orders',
    file: 'api/src/routes.ts',
  });
  expect(selected.before?.publicRoutes).toContainEqual(
    expect.objectContaining({ label: 'GET /shop/health' }),
  );
  expect(selected.before?.components).toContainEqual(
    expect.objectContaining({ file: 'web/src/Store.tsx' }),
  );
  expect(selected.before?.requiredUnitChecks.map((row) => row.file)).toContain(
    'web/src/store.test.ts',
  );
  expect(selected.plan.integrationChecks).toContainEqual(
    expect.objectContaining({ kind: 'consumer', consumer: 'store', provider: 'catalog' }),
  );
  expect(selected.comparison?.items).toContainEqual(
    expect.objectContaining({ severity: 'breaking', subject: 'catalog::GET /shop/health' }),
  );
  expect(selected.comparison?.items).toContainEqual(
    expect.objectContaining({ severity: 'additive', subject: 'catalog::GET /shop/status' }),
  );
  expect(JSON.stringify(selected)).not.toMatch(/Do not execute|app\.get|outside\.ts|\/shop\/other/);
  const explicit = await changeContext(project, { commit: 'HEAD', base: 'HEAD~2' });
  expect(explicit).toMatchObject({ base: first, commit: third });
  expect(explicit.comparison?.items).toContainEqual(
    expect.objectContaining({ severity: 'breaking', subject: 'catalog::GET /shop/health' }),
  );
  const work = await changeContext(project, { workingTree: true, base: second });
  expect(work).toMatchObject({
    base: second,
    commit: third,
    target: 'working-tree',
    changes: [{ input: 'committed', file: 'api/src/routes.ts' }],
  });
  expect(await git('status', '--porcelain')).toBe('');
}, 30000);

it('keeps index, unstaged, deleted and optional untracked inputs distinct without hooks or patch contents', async () => {
  const { first, project, git, save, repo } = await fixture();
  await rename(join(project, 'web/src/old name.ts'), join(project, 'web/src/new name.ts'));
  await git('add', '.');
  await rm(join(project, 'web/src/delete.ts'));
  await save('web/src/Store.tsx', "fetch('/shop/health'); const hiddenText=1234;");
  await save('web/src/new test.test.ts', "import './Store.js';");
  const status = await git('status', '--porcelain');
  const index = await readFile(join(repo, '.git/index'));
  const sentinel = join(repo, 'ran-hook');
  await writeFile(join(repo, '.git/hooks-check'), '#!/bin/sh\ntouch ran-hook\n', { mode: 0o700 });
  await git('config', 'core.fsmonitor', '.git/hooks-check');
  await git('config', 'diff.external', '.git/hooks-check');
  const report = await changeContext(project, { workingTree: true });
  expect(report, JSON.stringify(report)).toMatchObject({
    base: first,
    target: 'working-tree',
    historyComplete: true,
  });
  expect(report.changes).toContainEqual({
    input: 'staged',
    file: 'web/src/new name.ts',
    previous: 'web/src/old name.ts',
    status: 'R100',
  });
  expect(report.changes).toContainEqual({
    input: 'unstaged',
    file: 'web/src/delete.ts',
    status: 'D',
  });
  expect(report.changes).toContainEqual({
    input: 'unstaged',
    file: 'web/src/Store.tsx',
    status: 'M',
  });
  expect(JSON.stringify(report)).not.toMatch(/new test|hiddenText/);
  const capture = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(
      await runSrijikaCli([
        'change-context',
        '--project',
        project,
        '--working-tree',
        '--untracked',
        '--json',
      ]),
    ).toBe(0);
    const included = JSON.parse(String(capture.mock.lastCall?.[0])) as typeof report;
    expect(included.changes).toContainEqual({
      input: 'untracked',
      file: 'web/src/new test.test.ts',
      status: '?',
    });
    expect(included.plan.requiredUnitChecks.map((row) => row.file)).toContain(
      'web/src/new test.test.ts',
    );
  } finally {
    capture.mockRestore();
  }
  await expect(readFile(sentinel)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(join(repo, '.git/index'))).toEqual(index);
  expect(await git('-c', 'core.fsmonitor=false', 'status', '--porcelain')).toBe(status);
}, 30000);

it('distinguishes a missing shallow parent from a root commit and refuses unavailable Git inputs', async () => {
  const { first, root, repo, save, git, commit } = await fixture();
  await save('web/src/delete.ts', 'export const removed = false;');
  const second = await commit();
  const shallow = join(root, 'clone');
  await git('clone', '-q', '--depth=1', pathToFileURL(repo).href, shallow);
  expect(await changeContext(join(shallow, 'nested shop'), { commit: 'HEAD' })).toMatchObject({
    base: first,
    commit: second,
    status: 'incomplete',
    historyComplete: false,
    requiresFullVerification: true,
    changes: [],
  });
  expect(await changeContext(root, { workingTree: true })).toMatchObject({
    status: 'incomplete',
    historyComplete: false,
    requiresFullVerification: true,
    changes: [],
  });
  await expect(changeContext(repo, { commit: '--help' })).rejects.toThrow('local commit');
  await expect(changeContext(repo, { commit: 'HEAD', workingTree: true })).rejects.toThrow(
    'Choose',
  );
  await expect(changeContext(repo, { commit: 'HEAD', untracked: true })).rejects.toThrow('Choose');
}, 30000);

it('honors the current child disclosure policy when reading historical commits', async () => {
  const { project, save, commit } = await fixture();
  await save('web/src/delete.ts', 'export const removed = false;');
  const id = await commit();
  await save(
    'web/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['src/delete.ts'] }),
  );
  const report = await changeContext(project, { commit: id });
  expect(report).toMatchObject({
    status: 'incomplete',
    requiresFullVerification: true,
    changes: [],
  });
  expect(JSON.stringify(report)).not.toContain('delete.ts');
}, 30000);

it('retains declared consumers when a changed migration has no indexed node', async () => {
  const { project, save } = await fixture();
  await save('api/migrations/new.sql', 'ALTER TABLE orders ADD reference varchar(36);');
  await save('web/src/dynamic.ts', 'export const get = path => import(path);');
  const plan = await verificationPlan(project, ['api/migrations/new.sql']);
  expect(plan.mode).toBe('full');
  expect(plan.integrationChecks).toContainEqual(
    expect.objectContaining({ kind: 'consumer', provider: 'catalog', consumer: 'store' }),
  );
  expect(plan.requiredUnitChecks.map((row) => row.file)).toContain('web/src/store.test.ts');
  expect(plan.fullCiTriggers.map((item) => item.reason).join()).toContain('Unresolved connection');
}, 30000);

it('handles a new subproject introduced after the repository root commit', async () => {
  const { repo, first, commit } = await fixture();
  const app = join(repo, 'new project');
  await mkdir(join(app, 'src'), { recursive: true });
  await writeFile(join(app, 'srijika.config.json'), '{}');
  await writeFile(join(app, 'src/new.test.ts'), 'export const ready=true;');
  const head = await commit();
  const report = await changeContext(app, { commit: head });
  expect(report).toMatchObject({
    base: first,
    commit: head,
    historyComplete: true,
    before: null,
    status: 'complete',
  });
  expect(report.changes).toContainEqual({
    input: 'committed',
    file: 'src/new.test.ts',
    status: 'A',
  });
}, 30000);

it('preserves enclosing disclosure rules across nested commit and working-tree comparisons', async () => {
  const { repo, project, save, commit } = await fixture();
  const web = join(project, 'web');
  const policy = join(repo, 'srijika.disclosure.json');
  await writeFile(
    join(repo, 'srijika.workspace.json'),
    JSON.stringify({
      version: 3,
      apps: [{ id: 'store', root: 'nested shop/web', kind: 'react' }],
    }),
  );
  await save('web/src/hidden.ts', 'export const value = 1;');
  const open = await commit();
  await writeFile(
    policy,
    JSON.stringify({ version: 1, excludePaths: ['nested shop/web/src/hidden.ts'] }),
  );
  await save('web/src/hidden.ts', 'export const value = 2;');
  const protectedBase = await commit();
  await save('web/src/hidden.ts', 'export const value = 3;');
  const protectedHead = await commit();
  await save('web/src/published.ts', 'export const shown = true;');
  const visible = await commit();
  await rm(policy);
  expect(await changeContext(web, { commit: visible })).toMatchObject({
    status: 'complete',
    changes: [{ file: 'src/published.ts' }],
  });
  await save('web/src/hidden.ts', 'export const value = 4;');
  for (const options of [
    { commit: protectedBase, base: open },
    { commit: protectedHead },
    { workingTree: true, base: open },
  ]) {
    const report = await changeContext(web, options);
    expect(report).toMatchObject({
      status: 'incomplete',
      requiresFullVerification: true,
      changes: [],
    });
    expect(report.plan.fullCiTriggers[0]?.reason).toMatch(/withheld/);
    expect(JSON.stringify(report)).not.toContain('hidden.ts');
  }
  const unprotected = await commit();
  const fromBase = await changeContext(web, { workingTree: true, base: protectedBase });
  expect(fromBase).toMatchObject({
    base: protectedBase,
    commit: unprotected,
    changes: [],
    status: 'incomplete',
  });
  expect(JSON.stringify(fromBase)).not.toContain('hidden.ts');
  const allowed = await changeContext(web, { commit: unprotected, base: open });
  expect(allowed.status).toBe('complete');
  expect(allowed.changes.map((row) => row.file)).toContain('src/hidden.ts');
}, 30000);

it('rejects ambiguous ancestor policy spelling on every filesystem', async () => {
  const { project, save, commit } = await fixture();
  await save(
    'SRIJIKA.DISCLOSURE.JSON',
    JSON.stringify({ version: 1, excludePaths: ['web/src/hidden.ts'] }),
  );
  await save('web/src/hidden.ts', 'export const value = 1;');
  const id = await commit();
  await rm(join(project, 'SRIJIKA.DISCLOSURE.JSON'));
  const result = await changeContext(join(project, 'web'), { commit: id });
  expect(result).toMatchObject({
    status: 'incomplete',
    requiresFullVerification: true,
    changes: [],
  });
  expect(JSON.stringify(result)).not.toContain('hidden.ts');
}, 30000);

it.each([
  ['srijika.disclosure.json', 'web/src/internal-helper.ts'],
  ['web/srijika.disclosure.json', 'src/internal-helper.ts'],
])(
  'keeps the committed HEAD policy in %s when a working tree deletes it after an older base',
  async (policy, excluded) => {
    const { project, first, save, commit } = await fixture();
    await save(policy, JSON.stringify({ version: 1, excludePaths: [excluded] }));
    await save('web/src/internal-helper.ts', 'export const helper = true;');
    const head = await commit();
    await rm(join(project, policy));
    const report = await changeContext(project, { workingTree: true, base: first });
    expect(report).toMatchObject({
      status: 'incomplete',
      base: first,
      commit: head,
      requiresFullVerification: true,
      changes: [],
    });
    expect(report.plan.fullCiTriggers[0]?.reason).toMatch(/withheld/);
    expect(JSON.stringify(report)).not.toContain('internal-helper.ts');
  },
  30000,
);
