import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { checkHono } from './guide-hono.mts';

export async function verifyManaged(cli: string, work: string) {
  const run = async (...args: string[]) =>
    (
      await promisify(execFile)(process.execPath, args, {
        cwd: work,
        env: { PATH: process.env['PATH'], HOME: process.env['HOME'] },
        timeout: 60000,
      })
    ).stdout;
  const backend = (...args: string[]) => run(cli, 'backend', ...args);
  const profiles = JSON.parse(await backend('workspace', 'options', '--json')) as {
    target: string;
    mode: string;
    adapter: string;
    host: string;
    admin: boolean;
    database: string[];
  }[];
  assert.equal(profiles.filter((p) => p.target !== 'python').length, 21);
  const python = profiles.filter((p) => p.target === 'python');
  assert.equal(python.length, 13);
  for (const mode of ['managed', 'hybrid']) {
    const rows = python.filter((p) => p.mode === mode);
    assert.deepEqual(rows.map((p) => p.adapter).sort(), [
      'asgi',
      'custom',
      'fastapi',
      'none',
      'starter',
      'wsgi',
    ]);
    for (const row of rows) assert.deepEqual(row.database, ['sqlite', 'postgres']);
  }
  assert(python.some((p) => p.mode === 'architecture-only' && p.adapter === 'none'));
  for (const [target, host] of Object.entries({
    typescript: 'Hono',
    rust: 'Axum + Tokio',
    go: 'net/http',
  })) {
    for (const mode of ['managed', 'hybrid']) {
      const row = profiles.find(
        (p) => p.target === target && p.mode === mode && p.adapter === 'starter',
      );
      assert(row?.admin);
      assert.equal(row.host, host);
      assert.deepEqual(
        row.database,
        target === 'typescript' ? ['pglite', 'postgres', 'sqlite'] : ['postgres', 'sqlite'],
      );
    }
  }
  const structure = join(work, '../structure');
  await backend(
    'workspace',
    'create',
    structure,
    '--target',
    'typescript',
    '--mode',
    'architecture-only',
  );
  assert.match(
    await backend(
      'check',
      join(structure, 'apps/api'),
      '--architecture-only',
      '--target',
      'typescript',
    ),
    /Files checked: 1 · Dependencies: 0/u,
  );
  const shop = join(work, 'shop');
  const api = join(shop, 'apps/api');
  const dist = join(work, 'panel');
  await backend(
    'workspace',
    'create',
    shop,
    '--target',
    'typescript',
    '--mode',
    'managed',
    '--database',
    'sqlite',
    '--apps',
    'admin',
  );
  const choice: unknown = JSON.parse(await readFile(join(shop, 'srijika.backend.json'), 'utf8'));
  assert.deepEqual(choice, {
    version: 1,
    target: 'typescript',
    mode: 'managed',
    adapter: 'starter',
    auth: 'builtin',
    database: 'sqlite',
    apps: ['admin'],
  });
  assert.match(await backend('check', api), /Backend resources: 9/u);
  const plan = JSON.parse(await backend('migrate', 'plan', api)) as {
    id: string;
    sql: string;
    warnings: unknown[];
  };
  assert.equal(plan.id, '000001');
  assert.deepEqual(plan.warnings, []);
  assert.match(plan.sql, /CREATE TABLE "srijika_data_orders"/u);
  assert.doesNotMatch(plan.sql, /\b(?:DROP|TRUNCATE|DELETE)\b/iu);
  await backend('migrate', 'apply', api);
  assert.deepEqual(JSON.parse(await backend('migrate', 'inspect', api)), {
    applied: ['000001'],
    pending: [],
  });
  const result = JSON.parse(await backend('export', api)) as {
    revision: string;
    directory: string;
    files: string[];
  };
  assert.match(result.revision, /^[0-9a-f]{64}$/u);
  assert.equal(result.directory, '.srijika/generated/contracts/' + result.revision);
  for (const file of ['client.mjs', 'client.d.mts', 'openapi.json', 'contract.json']) {
    assert(result.files.includes(file));
    assert((await readFile(join(api, result.directory, file))).length);
  }
  await backend('admin', 'build', shop, '--out', dist);
  await run(join(work, '../node_modules/typescript/bin/tsc'), '--noEmit', '-p', api);
  const impact = JSON.parse(
    await backend(
      'impact',
      shop,
      '--node',
      'orders/field/note',
      '--direction',
      'downstream',
      '--limit',
      '50',
    ),
  ) as { items: { node: { id: string } }[] };
  const affected = impact.items.map((item) => item.node.id);
  for (const name of ['screen/admin/orders', 'orders/client/list', 'orders/operation/create'])
    assert(affected.includes(name), name);
  await checkHono(cli, work, api, dist, join(api, result.directory, 'client.mjs'));
  console.log(
    'Verified 34 profiles, Hono, SQLite, static admin, owner setup, grants, client, impact and headless restart.',
  );
}
