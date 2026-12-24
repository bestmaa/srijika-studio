import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, realpath, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, onTestFinished, vi } from 'vitest';
import {
  previewIntegration,
  verifyIntegration,
  type CombinedCheck,
} from '../../packages/developer-engine/src/integration-checks';
import { createWorkPermissions } from '../../packages/developer-engine/src/work-permissions';

async function repo(kind: 'clean' | 'semantic' | 'test' | 'conflict') {
  const baseDir = await realpath(await mkdtemp(join(tmpdir(), 'merge-review-')));
  onTestFinished(() => rm(baseDir, { recursive: true, force: true }));
  const root = join(baseDir, 'project');
  await mkdir(join(root, 'src'), { recursive: true });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name)),
  );
  const config = join(baseDir, 'empty');
  await writeFile(config, '');
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config });
  const git = async (...args: string[]) =>
    (
      await promisify(execFile)(
        'git',
        [
          '-c',
          'core.autocrlf=false',
          '-c',
          'user.name=Fixture',
          '-c',
          'user.email=fixture@example.invalid',
          ...args,
        ],
        { cwd: root, env },
      )
    ).stdout.trim();
  await git('init', '--quiet', '--template=');
  const save = (name: string, text: string) => writeFile(join(root, 'src', name + '.mjs'), text);
  const commit = async () => {
    await git('add', '.');
    await git('commit', '-qm', 'Fixture change');
    return git('rev-parse', 'HEAD');
  };
  await writeFile(join(root, 'srijika.config.json'), '{}');
  await save('price', 'export const unit=1;\n');
  await save('total', "import {unit} from './price.mjs';\nexport const total=unit;\n");
  const assertion = "import {total} from './total.mjs';\nif(total>3)throw new Error('too much');\n";
  await save('price.test', assertion);
  await save('other.test', 'export const healthy=true;\n');
  const base = await commit();
  await save('price', 'export const unit=2;\n');
  const left = await commit();
  await git('checkout', '--detach', base);
  if (kind === 'conflict') await save('price', 'export const unit=3;\n');
  else if (kind === 'test') await save('price.test', assertion.replace('>3', '>5'));
  else
    await save(
      'total',
      "import {unit} from './price.mjs';\nexport const total=unit" +
        (kind === 'semantic' ? '*2' : '+1') +
        ';\n',
    );
  const right = await commit();
  await writeFile(join(root, 'scratch.md'), 'Keep these notes.');
  const scope = { root, task: 'verify' };
  const boundary = createWorkPermissions();
  boundary.grant({ scope, capability: 'test', paths: ['.'] });
  const verify = vi.fn(async (cwd: string, check: CombinedCheck) => {
    const tests =
      check.mode === 'full' ? ['src/price.test.mjs', 'src/other.test.mjs'] : check.tests;
    const passed = await promisify(execFile)(process.execPath, ['--test', ...tests], { cwd }).then(
      () => true,
      () => false,
    );
    return { ...check, checks: tests.length, tests, passed, failed: passed ? 0 : 1 };
  });
  return { root, input: { base, left, right }, git, host: { boundary, task: scope.task, verify } };
}

it.each(['clean', 'semantic', 'test'] as const)(
  'compares %s integration against an independent full test run',
  async (kind) => {
    const { root, input, host, git } = await repo(kind);
    const initial = await git('status', '--porcelain');
    const start = performance.now();
    const plan = await previewIntegration(root, input);
    const actual = await verifyIntegration(root, input, plan.revision, host);
    const scoped = performance.now() - start;
    const fullStart = performance.now();
    const other = { ...input, full: true };
    const all = await previewIntegration(root, other);
    const complete = await verifyIntegration(root, other, all.revision, host);
    if (process.env['SRIJIKA_INTEGRATION_BENCHMARK'])
      console.log({ kind, scoped, full: performance.now() - fullStart, mode: plan.mode });
    expect(actual.status).toBe(complete.status);
    expect(actual.status).toBe(kind === 'semantic' ? 'failed' : 'verified');
    expect(actual.tree).toBe(complete.tree);
    if (kind === 'test')
      expect(plan).toMatchObject({ mode: 'full', testChanges: 1, reasons: ['test-review'] });
    else expect(plan).toMatchObject({ mode: 'selected', tests: ['src/price.test.mjs'] });
    expect(await git('status', '--porcelain')).toBe(initial);
    expect(await git('rev-parse', 'HEAD')).toBe(input.right);
    expect(await readFile(join(root, 'scratch.md'), 'utf8')).toBe('Keep these notes.');
    for (const [path] of host.verify.mock.calls) await expect(realpath(path)).rejects.toThrow();
  },
  30000,
);

it('never runs a verification callback for an unresolved text conflict', async () => {
  const { root, input, host } = await repo('conflict');
  await expect(verifyIntegration(root, input, 'old', host)).rejects.toThrow(/conflict/);
  expect(host.verify).not.toHaveBeenCalled();
});

it('rejects stale approvals, missing grants, switched revisions and edits during verification', async () => {
  const { root, input, host } = await repo('clean');
  const plan = await previewIntegration(root, input);
  await expect(
    verifyIntegration(root, { ...input, full: true }, plan.revision, host),
  ).rejects.toThrow(/exact combined/);
  await expect(
    verifyIntegration(root, input, plan.revision, { ...host, boundary: createWorkPermissions() }),
  ).rejects.toThrow(/permission/);
  expect(host.verify).not.toHaveBeenCalled();
  expect(
    (
      await verifyIntegration(root, input, plan.revision, {
        ...host,
        verify: (_dir, checks) =>
          Promise.resolve({ ...checks, passed: true, revision: 'other', failed: 0, checks: 1 }),
      })
    ).status,
  ).toBe('failed');
  await expect(
    verifyIntegration(root, input, plan.revision, {
      ...host,
      verify: async (dir, checks) => {
        await writeFile(join(dir, 'src/price.test.mjs'), '');
        return { ...checks, passed: true, failed: 0, checks: 1 };
      },
    }),
  ).rejects.toThrow(/changed/);
}, 30000);

it('marks an exported contract change for full review', async () => {
  const { root, input, git } = await repo('clean');
  await git('checkout', '--detach', input.base);
  await writeFile(join(root, 'src/orders.resource.ts'), "export const keys = ['id'];\n");
  await git('add', 'src/orders.resource.ts');
  await git('commit', '-qm', 'Declare a resource');
  const right = await git('rev-parse', 'HEAD');
  expect(await previewIntegration(root, { ...input, right })).toMatchObject({
    mode: 'full',
    contractChanges: 1,
    reasons: ['contract-review'],
  });
});

it('honors nested path exclusions for changed files and selected tests', async () => {
  const { root, input } = await repo('clean');
  const policy = join(root, 'src', 'srijika.disclosure.json');
  await writeFile(policy, JSON.stringify({ version: 1, excludePaths: ['price.test.mjs'] }));
  const preview = await previewIntegration(root, input);
  expect(preview.mode).toBe('full');
  expect(JSON.stringify(preview)).not.toContain('price.test.mjs');
  await writeFile(policy, JSON.stringify({ version: 1, excludePaths: ['price.mjs'] }));
  await expect(previewIntegration(root, input)).rejects.toThrow(/withheld/);
});
