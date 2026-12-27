import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { backend, build, generated, type Target } from './guide-native.mts';
import { verifyDeployment } from './guide-managed-native-http.mts';

const api = 'apps/api';
const history = { applied: ['000001'], pending: [] };

async function contract(cli: string, cwd: string, target: Target) {
  const result = (await backend(cli, cwd, 'export', api, '--target', target)) as {
    directory: string;
    revision: string;
  };
  assert.match(result.revision, /^[a-f0-9]{64}$/u);
  assert.equal(result.directory, '.srijika/generated/contracts/' + result.revision);
  const client = join(cwd, 'packages/api-client');
  await Promise.all(
    ['contract.json', 'openapi.json', 'client.mjs', 'client.ts', 'client.d.mts'].map(
      async (name) => {
        const [copy, source] = await Promise.all([
          readFile(join(client, name)),
          readFile(join(cwd, api, result.directory, name)),
        ]);
        assert(
          copy.length > 0 && copy.equals(source),
          name + ' differs from the exported contract',
        );
        assert(!copy.includes('internal_note'), 'A private field leaked in ' + name);
      },
    ),
  );
  const schema = JSON.parse(await readFile(join(client, 'openapi.json'), 'utf8')) as {
    paths: Record<
      string,
      Record<string, { operationId: string; responses: Record<string, unknown> }>
    >;
  };
  assert.deepEqual(Object.keys(schema.paths).sort(), ['/api/orders', '/api/orders/{id}']);
  for (const [method, action, status] of [
    ['get', 'list', '200'],
    ['post', 'create', '201'],
    ['get', 'read', '200'],
    ['patch', 'update', '200'],
    ['delete', 'delete', '204'],
  ] as const) {
    const path = action === 'list' || action === 'create' ? '/api/orders' : '/api/orders/{id}';
    const entry = schema.paths[path]?.[method];
    assert.equal(entry?.operationId, 'orders.' + action);
    assert(entry?.responses[status]);
  }
  return { client: join(client, 'client.mjs'), revision: result.revision };
}

async function generate(cli: string, work: string, target: Target) {
  const cwd = join(work, target);
  await backend(
    cli,
    work,
    'workspace',
    'create',
    target,
    '--target',
    target,
    '--database',
    'sqlite',
    '--apps',
    'admin',
  );
  assert.deepEqual(JSON.parse(await readFile(join(cwd, 'srijika.backend.json'), 'utf8')), {
    version: 1,
    target,
    mode: 'managed',
    database: 'sqlite',
    adapter: 'starter',
    auth: 'builtin',
    apps: ['admin'],
  });
  const types = await generated(cli, cwd, target);
  assert(types.includes('internal_note'));
  const [architecture, output] = await Promise.all([
    backend(cli, cwd, 'check', api, '--architecture-only', '--target', target),
    contract(cli, cwd, target),
  ]);
  assert.deepEqual((architecture as { diagnostics: unknown[] }).diagnostics, []);
  const plan = (await backend(cli, cwd, 'migrate', 'plan', api, '--target', target)) as {
    id: string;
    sql: string;
  };
  assert.equal(plan.id, '000001');
  for (const table of ['orders', 'accounts', 'sessions', 'permissions'])
    assert(plan.sql.includes('srijika_data_' + table));
  assert.deepEqual(await backend(cli, cwd, 'migrate', 'apply', api), history);
  return { cwd, ...output };
}

async function stage(cli: string, cwd: string, target: Target, root: string) {
  const out = join(root, api);
  const panel = join(root, 'public');
  const [binary] = await Promise.all([
    build(cwd, target, true),
    backend(cli, cwd, 'admin', 'build', '.', '--out', panel),
  ]);
  assert.deepEqual((await readdir(panel)).sort(), [
    'admin.css',
    'admin.js',
    'admin.json',
    'graph.js',
    'index.html',
    'team.js',
  ]);
  const source = join(cwd, api);
  const db = '.srijika/local-db';
  await mkdir(join(out, db), { recursive: true, mode: 0o700 });
  await Promise.all([
    copyFile(binary, join(root, 'orders')),
    copyFile(join(source, 'srijika.database.json'), join(out, 'srijika.database.json')),
    copyFile(join(source, db, 'data.sqlite'), join(out, db, 'data.sqlite')),
    cp(join(source, 'migrations'), join(out, 'migrations'), { recursive: true }),
  ]);
  assert.deepEqual((await readdir(root)).sort(), ['apps', 'orders', 'public']);
  assert.deepEqual((await readdir(out)).sort(), [
    '.srijika',
    'migrations',
    'srijika.database.json',
  ]);
}

export async function verifyManagedNative(cli: string, work: string): Promise<void> {
  assert(isAbsolute(cli) && isAbsolute(work));
  await mkdir(work, { recursive: true });
  assert.deepEqual(await readdir(work), []);
  let reference: string | undefined;
  for (const target of ['go', 'rust'] as const) {
    const { cwd, client, revision } = await generate(cli, work, target);
    reference ??= revision;
    assert.equal(revision, reference, 'Go and Rust public contracts differ.');
    const root = await mkdtemp(join(tmpdir(), 'sj-native-runtime-'));
    try {
      await stage(cli, cwd, target, root);
      await verifyDeployment(root, client);
      assert.deepEqual(await backend(cli, root, 'migrate', 'inspect', api), history);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
    console.log(
      'Verified managed ' +
        target +
        ' release, static admin, SQLite, sessions, grants, CRUD and restart.',
    );
  }
}
