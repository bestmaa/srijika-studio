import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writePortableExamples(work: string) {
  const docs = await readFile(
    new URL('../../../docs/PORTABLE-MODULES.md', import.meta.url),
    'utf8',
  );
  const [manifest, catalog] = [...docs.matchAll(/```json\n([\s\S]*?)\n```/g)].map(
    (match) => match[1]!,
  );
  assert(manifest && catalog);
  await writeFile(join(work, 'ledger.json'), manifest);
  await writeFile(join(work, 'catalog.json'), catalog);
}

export async function verifyModules(cli: string, work: string) {
  await mkdir(work);
  function run(code: number, ...args: string[]) {
    const processResult = spawnSync(process.execPath, [cli, ...args, '--json'], {
      cwd: work,
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(processResult.status, code, processResult.stderr || processResult.stdout);
    return JSON.parse(processResult.stdout) as Record<string, unknown>;
  }
  await writePortableExamples(work);
  assert.equal(run(0, 'module', 'validate', 'ledger.json')['ok'], true);
  const plan = ['module', 'plan', 'catalog.json', '--target', 'go'];
  assert.equal(run(1, ...plan)['ok'], false);
  assert.deepEqual(run(0, ...plan, '--bindings', 'builtin,files')['modules'], [
    '@shop/ledger',
    'invoices',
  ]);

  run(0, 'backend', 'init', '.', '--database', 'sqlite');
  const status = () =>
    run(0, 'module', 'status')['modules'] as {
      name: string;
      enabled: boolean;
      ejected: boolean;
    }[];
  const settings = () => status().find((item) => item.name === 'settings');
  assert.deepEqual(status(), []);
  function change(action: string) {
    const args = ['module', action, 'settings'];
    const preview = run(0, ...args);
    assert.equal(preview['applied'], false);
    const id = preview['planId'];
    assert(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id));
    assert.equal(run(0, ...args, '--plan-id', id)['applied'], true);
  }
  change('install');
  change('disable');
  assert.equal(settings()?.enabled, false);
  change('enable');
  for (const action of ['remove', 'eject']) {
    const impact = run(0, 'module', 'impact', action, 'settings');
    assert.deepEqual(impact['blockers'], []);
    assert(!('planId' in impact));
    change(action);
    if (action === 'remove') {
      assert.equal(settings(), undefined);
      change('install');
    }
  }
  assert.equal(settings()?.ejected, true);
  assert.equal(run(1, 'module', 'remove', 'settings')['ok'], false);
}
