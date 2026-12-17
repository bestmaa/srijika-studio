import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyPython(cli: string, work: string) {
  await mkdir(work);
  const setup = (name: string, answers: string[]) => {
    const result = spawnSync(
      process.execPath,
      [cli, 'backend', 'workspace', 'create', name, '--interactive'],
      {
        cwd: work,
        input: answers.join('\n') + '\n',
        encoding: 'utf8',
        timeout: 60000,
        env: { PATH: process.env['PATH'] },
      },
    );
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    return result.stderr;
  };
  const prompts = setup('structure', ['python', 'architecture-only']);
  assert.doesNotMatch(prompts, /Adapter|Identity|Database|Apps/u);
  const worker = setup('jobs', ['python', 'managed', 'none', 'sqlite', 'custom']);
  assert.doesNotMatch(worker, /Apps/u);
  const source = join(work, 'jobs/apps/api');
  assert(!(await readdir(source)).includes('requirements.txt'));
  assert.match(await readFile(join(source, 'src/worker.py'), 'utf8'), /service.dispatch/u);
  const http = setup('web', ['python', 'hybrid', 'asgi', 'sqlite', 'admin,storefront']);
  assert.doesNotMatch(http, /Identity/u);
  const root = join(work, 'web');
  const recipe: unknown = JSON.parse(await readFile(join(root, 'srijika.backend.json'), 'utf8'));
  assert.deepEqual(recipe, {
    version: 1,
    target: 'python',
    mode: 'hybrid',
    adapter: 'asgi',
    database: 'sqlite',
    auth: 'builtin',
    apps: ['admin', 'storefront'],
  });
  assert.match(await readFile(join(root, 'apps/api/src/main.py'), 'utf8'), /with_identity/u);
  assert.match(
    await readFile(join(root, 'packages/api-client/openapi.json'), 'utf8'),
    /orders\/\{id\}\/cancel/u,
  );
  assert.deepEqual(await readdir(join(root, 'apps/api/src/features/orders/operations/cancel')), [
    'cancel.py',
  ]);
}
