import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export type Target = 'rust' | 'go';
const api = 'apps/api';
const operation = 'src/features/orders/operations/cancel/';
const local = { PATH: process.env['PATH'], HOME: process.env['HOME'] };

export async function backend(cli: string, cwd: string, ...args: string[]) {
  const { stdout } = await exec(process.execPath, [cli, 'backend', ...args, '--json'], {
    cwd,
    env: local,
    timeout: 60_000,
  });
  return JSON.parse(stdout) as unknown;
}

async function edit(cli: string, cwd: string, target: Target) {
  const go = target === 'go';
  const file = operation + (go ? 'cancel.go' : 'mod.rs');
  const helper = go ? 'src/shared/shipping/quote.go' : operation + 'shipping.rs';
  const shipping = join(cwd, api, helper);
  const [bindings, graph, body] = await Promise.all([
    backend(cli, cwd, 'bindings', api, '--target', target),
    backend(
      cli,
      cwd,
      'impact',
      '.',
      '--node',
      'orders/implementation/cancel',
      '--direction',
      'upstream',
      '--limit',
      '50',
    ),
    readFile(shipping, 'utf8'),
  ]);
  const { registration } = bindings as { registration: { actions: Record<string, unknown> } };
  assert.deepEqual(registration.actions['orders.cancel'], {
    file,
    symbol: go ? 'Cancel' : 'cancel',
  });
  const { items } = graph as { items: { node: { location?: { file: string } } }[] };
  assert(items.some(({ node }) => node.location?.file === api + '/' + helper));
  const updated = body.replace('100 + grams', '125 + grams');
  assert.notEqual(updated, body);
  await writeFile(shipping, updated);
  const report = (await backend(
    cli,
    cwd,
    'check',
    api,
    '--architecture-only',
    '--target',
    target,
  )) as {
    files: { path: string; meaningfulLines: number; owner: { root?: string } }[];
    diagnostics: unknown[];
  };
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.files.find((f) => f.path === file)?.owner.root, operation.slice(0, -1));
  assert(report.files.some((f) => f.path === helper && f.meaningfulLines <= 28));
  return async () => assert.equal(await readFile(shipping, 'utf8'), updated);
}

export async function generated(cli: string, cwd: string, target: Target) {
  const generator = target + '-postgres';
  const args = ['generate', api, '--generator', generator];
  const plan = (await backend(cli, cwd, ...args, '--dry-run')) as {
    planId: string;
    directory: string;
    changes: { kind: string }[];
    manifest: { generator: string; files: { path: string; hash: string }[] };
  };
  assert.equal(plan.directory, '.srijika/generated/backend/' + generator);
  assert.equal(plan.manifest.generator, generator);
  assert(plan.changes.length > 0 && plan.changes.every((c) => c.kind === 'unchanged'));
  await backend(cli, cwd, ...args, '--apply', plan.planId);
  const out = join(cwd, api, plan.directory);
  assert.deepEqual(JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')), plan.manifest);
  const model = target === 'go' ? 'model/models.go' : 'models.rs';
  assert(plan.manifest.files.some((f) => f.path === model));
  await Promise.all(
    plan.manifest.files.map(async (f) => {
      const buf = await readFile(join(out, f.path));
      assert.equal(createHash('sha256').update(buf).digest('hex'), f.hash);
    }),
  );
  return readFile(join(out, model), 'utf8');
}

export async function build(cwd: string, target: Target, release = false) {
  const timeout = 600_000;
  if (target === 'go') {
    const flags = release ? ['-trimpath', '-ldflags=-s -w'] : [];
    await exec(
      'go',
      ['build', '-mod=readonly', ...flags, '-o', 'orders', './apps/api/cmd/orders'],
      {
        cwd,
        timeout,
        env: {
          ...process.env,
          CGO_ENABLED: '1',
          GOENV: 'off',
          GOWORK: join(cwd, 'go.work'),
          GOTOOLCHAIN: 'local',
          GOCACHE: join(cwd, '.go-cache'),
        },
      },
    );
    return join(cwd, 'orders');
  }
  await exec(
    'cargo',
    [
      'build',
      '--quiet',
      ...(release ? ['--release'] : []),
      '--locked',
      '--manifest-path',
      'apps/api/Cargo.toml',
      '--target-dir',
      'target',
    ],
    { cwd, timeout },
  );
  return join(cwd, 'target', release ? 'release' : 'debug', 'srijika-orders');
}

const exercise = `import { createClient } from './packages/api-client/client.mjs';
const baseUrl = process.env.API;
const headers = { authorization: 'Bearer ' + process.env.SRIJIKA_EDITOR_TOKEN };
const { orders } = createClient({ baseUrl, headers });
const { data: row } = await orders.create({ input: { note: 'Lunch' } });
const id = row.id;
if (!id || 'internal_note' in row) throw Error('Unexpected public row');
try {
  await orders.cancel({ id, input: { grams: -1 } });
  throw Error('Expected a failed quote');
} catch (error) {
  if (error.status !== 502) throw error;
}
const ticket = await fetch(baseUrl + '/api/tickets/' + id, { headers });
const before = (await ticket.json()).data;
if (!ticket.ok || before.id !== id || before.status !== null) throw Error('Rollback');
const cancel = () => orders.cancel({ id, input: { grams: 100 } });
const { data } = await cancel();
const replay = await cancel();
if (data.shipping_cents !== 135 || replay.data.cancel_count !== 1) throw Error('Cancellation');
console.log(data.status, data.shipping_cents, replay.data.cancel_count);`;

export async function withNative(
  binary: string,
  cwd: string,
  args: string[],
  env: Record<string, string>,
  check: (origin: string) => Promise<void>,
) {
  const child = spawn(binary, ['--port', '0', ...args], {
    cwd,
    env: { ...env, PATH: '' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const ended = new Promise<number | null>((resolve) => {
    child.once('error', () => {
      lines.close();
      resolve(null);
    });
    child.once('close', resolve);
  });
  const limit = setTimeout(() => child.kill('SIGKILL'), 40_000);
  try {
    const first = await lines[Symbol.asyncIterator]().next();
    assert(
      !first.done && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(first.value),
      'Expected a loopback address',
    );
    const url = first.value;
    const denied = await fetch(url + '/api/orders', {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    await denied.body?.cancel();
    assert.equal(denied.status, 403);
    await check(url);
  } finally {
    clearTimeout(limit);
    lines.close();
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await ended;
    clearTimeout(timer);
  }
  assert.equal(await ended, 0);
  assert(!(await readdir(join(cwd, api, '.srijika/local-db'))).includes('owner.lock'));
}

async function run(binary: string, cwd: string) {
  const key = randomUUID();
  await withNative(binary, cwd, [], { SRIJIKA_EDITOR_TOKEN: key }, async (url) => {
    const client = exec(process.execPath, ['--input-type=module', '-'], {
      cwd,
      env: { PATH: '', SRIJIKA_EDITOR_TOKEN: key, API: url },
      timeout: 15000,
    });
    client.child.stdin?.end(exercise);
    assert.equal((await client).stdout.trim(), 'cancelled 135 1');
  });
}

export async function verifyNative(cli: string, work: string): Promise<void> {
  assert(isAbsolute(cli) && isAbsolute(work));
  const guide = new URL('../../../docs/BACKEND_NATIVE_QUICKSTART.md', import.meta.url);
  const text = (await readFile(guide, 'utf8')).replaceAll('\r\n', '\n');
  assert(
    text.includes(exercise),
    'Keep the documented client example in sync with the native check.',
  );
  await mkdir(work, { recursive: true });
  assert.deepEqual(await readdir(work), []);
  for (const target of ['go', 'rust'] as const) {
    const cwd = join(work, target);
    await backend(
      cli,
      work,
      'workspace',
      'create',
      target,
      '--target',
      target,
      '--mode',
      'hybrid',
      '--database',
      'sqlite',
    );
    assert.deepEqual(JSON.parse(await readFile(join(cwd, 'srijika.backend.json'), 'utf8')), {
      version: 1,
      target,
      mode: 'hybrid',
      database: 'sqlite',
      adapter: 'starter',
      auth: 'custom',
      apps: [],
    });
    const unchanged = await edit(cli, cwd, target);
    const types = await generated(cli, cwd, target);
    assert(types.includes(target === 'go' ? 'F_grams int32' : 'f_grams: i32'));
    await unchanged();
    const migration = (await backend(cli, cwd, 'migrate', 'plan', api, '--target', target)) as {
      id: string;
      sql: string;
    };
    assert.equal(migration.id, '000001');
    assert(migration.sql.includes('srijika_data_orders'));
    assert.deepEqual(await backend(cli, cwd, 'migrate', 'apply', api), {
      applied: ['000001'],
      pending: [],
    });
    const file = await build(cwd, target);
    await run(file, cwd);
    assert.deepEqual(await backend(cli, cwd, 'migrate', 'inspect', api), {
      applied: ['000001'],
      pending: [],
    });
  }
  const contracts = await Promise.all(
    ['go', 'rust'].map((t) => readFile(join(work, t, 'packages/api-client/openapi.json'), 'utf8')),
  );
  assert.equal(contracts[0], contracts[1]);
}
