import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { installCandidate } from './guide-install.mts';
import { field, writeMenu, editPrice, testFile, pricing } from './inspection-fixture.mts';

const exec = promisify(execFile);
const work = await realpath(await mkdtemp(join(tmpdir(), 'review-menu-')));
try {
  const cli = await installCandidate(work);
  const api = join(work, 'menu');
  const shop = join(work, 'shop');
  await mkdir(api);
  const call = async (...args: string[]) =>
    exec(process.execPath, [cli, ...args], {
      cwd: work,
      timeout: 60000,
      env: { ...process.env, XDG_CACHE_HOME: work, XDG_STATE_HOME: work },
      maxBuffer: 4 * 1024 * 1024,
    });
  const json = async (...args: string[]) =>
    JSON.parse((await call(...args, '--json')).stdout) as Record<string, unknown>;
  await call('backend', 'init', api, '--database', 'sqlite');
  await writeMenu(api);
  const project = ['--project', api];
  const query = ['context', field, '--compact', '--tokens', '500', '--stats', ...project];
  async function inspect(cache: string, automatic = false) {
    const start = performance.now();
    const { stdout, stderr } = await call(
      ...query,
      '--cache',
      cache,
      ...(automatic ? [] : ['--record']),
    );
    const time = performance.now() - start;
    const stats = JSON.parse(
      stderr.split('\n').find((line) => line.startsWith('{"mode"')) ?? '{}',
    ) as {
      parsed: number;
      reused: number;
      elapsedMs: number;
      sharing?: { state: string; waitMs: number; bytes: number };
    };
    const bytes = Buffer.byteLength(stdout.trim());
    assert(bytes <= 1500);
    const page = JSON.parse(stdout) as { tests: string[]; items: { file: string }[] };
    assert(page.tests.includes('file/' + testFile));
    assert(page.items.some((item) => item.file === pricing));
    console.log('Inspection', cache, JSON.stringify({ time, bytes, ...stats }));
    return { stdout, stats };
  }
  const first = await inspect('off');
  assert.equal((await json('usage', 'status', ...project))['enabled'], false);
  await call('usage', 'enable', ...project);
  const simultaneous = await Promise.all(Array.from({ length: 4 }, () => inspect('disk', true)));
  for (const result of simultaneous) {
    assert.equal(result.stdout, first.stdout);
    assert(
      result.stats.sharing && result.stats.sharing.bytes > 0 && result.stats.sharing.waitMs >= 0,
    );
  }
  assert.equal(simultaneous.filter(({ stats }) => stats.reused > 0).length, 3);
  assert.equal((await json('usage', 'status', ...project))['enabled'], true);
  await call(...query, '--no-record');
  await call('usage', 'disable', ...project);
  await call(...query);
  assert.equal((await json('usage', 'status', ...project))['enabled'], false);
  const warm = await inspect('disk');
  assert.equal(warm.stdout, first.stdout);
  assert(warm.stats.reused > 0);
  await call('summary', 'refresh', ...project);
  await editPrice(api, 2);
  const edit = await inspect('disk');
  assert.notEqual(edit.stdout, first.stdout);
  assert.equal(edit.stdout, (await inspect('off')).stdout);
  await call('summary', 'refresh', ...project);
  await call('summary', 'check', ...project);
  const selected = await json('affected-tests', pricing, '--runner', 'node', ...project);
  assert.equal(selected['mode'], 'selected');
  assert.equal((selected['tests'] as unknown[]).length, 1);
  const all = await json('affected-tests', '--all', '--runner', 'node', ...project);
  assert.equal((all['tests'] as unknown[]).length, 2);
  const usage = await json('usage', 'show', ...project);
  assert.equal((usage['rows'] as unknown[]).length, 8);
  await call('usage', 'clear', ...project);
  await call(...query, '--cache', 'clear');
  await call(
    'backend',
    'workspace',
    'create',
    shop,
    '--strict',
    '--database',
    'sqlite',
    '--apps',
    'admin,seller',
  );
  const selection = ['features', 'restaurant', '--project', shop, '--app', 'api'];
  const review = await json(...selection);
  assert.equal(typeof review['planId'], 'string');
  const installed = await json(...selection, '--plan-id', String(review['planId']));
  assert.equal(installed['applied'], true);
  const workflow = ['backend', 'workflow', join(shop, 'apps/api')];
  const plan = await json(...workflow);
  await call(...workflow, '--apply', String(plan['planId']));
  await call(...workflow, '--verify');
  console.log(
    'Verified selected tests, full suite, summary refresh, local usage and reviewed feature workflow.',
  );
} finally {
  await rm(work, { recursive: true, force: true });
}
