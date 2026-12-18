import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const registry = 'https://registry.npmjs.org/';
const baselines = [
  {
    version: '0.11.0',
    integrity:
      'sha512-FuXLIs5qend+fKpr3eqVNVAbBZ3T9egf5RFRDQoGAnyC3dYGXP8E3Qz/6Xxbo8YD+hV1LAsILdRdKiyU2WWFEw==',
  },
  {
    version: '0.12.0',
    integrity:
      'sha512-7PAZq9xG1rhQYHpHevoe+Ct2fB/q3eS/Fl+O/KcmAL/8v/gLse7Iec6zoW4tpi3fZlwJYsqRTX27EKhBjfBsBA==',
  },
];
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function installBaseline(root: string, { version, integrity }: (typeof baselines)[number]) {
  const release = registry + '@srijika/cli/-/cli-' + version + '.tgz';
  const prefix = join(root, 'release');
  const archive = join(prefix, 'cli.tgz');
  await mkdir(prefix);
  await writeFile(join(prefix, 'package.json'), '{"private":true}\n', { flag: 'wx' });
  const reply = await fetch(release, { redirect: 'error', signal: AbortSignal.timeout(60000) });
  assert.equal(reply.status, 200);
  const bytes = Buffer.from(await reply.arrayBuffer());
  assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), integrity);
  await writeFile(archive, bytes, { flag: 'wx' });
  execFileSync(
    'npm',
    [
      'install',
      '--prefix',
      prefix,
      '--registry',
      registry,
      '--ignore-scripts',
      '--omit=optional',
      '--no-audit',
      '--no-fund',
      '--save-exact',
      archive,
      '@types/node@22.19.21',
    ],
    { cwd: prefix, env: { HOME: root, PATH: process.env['PATH'] }, timeout: 180000, stdio: 'pipe' },
  );
  const folder = join(prefix, 'node_modules/@srijika/cli');
  assert.equal(await realpath(folder), folder);
  const installed = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
  };
  assert.equal(installed.name, '@srijika/cli');
  assert.equal(installed.version, version);
  return join(folder, 'dist/cli.mjs');
}

async function tool(entry: string, root: string) {
  const file = await realpath(entry);
  const modules = resolve(dirname(file), '../../..');
  assert.equal(file, join(modules, '@srijika/cli/dist/cli.mjs'));
  const node = (...args: string[]) =>
    execFileSync(process.execPath, args, {
      cwd: root,
      timeout: 60000,
      stdio: 'pipe',
      encoding: 'utf8',
      env: { HOME: root, PATH: '' },
    });
  const backend = (...args: string[]): unknown => JSON.parse(node(file, 'backend', ...args));
  return {
    file,
    modules,
    backend,
    version: node(file, '--version').trim(),
    checkOutput(...paths: string[]) {
      node(
        join(modules, 'typescript/bin/tsc'),
        '--ignoreConfig',
        '--noEmit',
        '--strict',
        '--module',
        'NodeNext',
        '--target',
        'ES2023',
        '--exactOptionalPropertyTypes',
        '--noUncheckedIndexedAccess',
        ...paths,
      );
    },
    typecheck(api: string) {
      node(join(modules, 'typescript/bin/tsc'), '--project', api);
    },
  };
}
type Tool = Awaited<ReturnType<typeof tool>>;

async function customize(api: string) {
  const source = join(api, 'src/features/orders/orders.resource.ts');
  const server = join(api, 'srijika.server.ts');
  const [orders, auth] = await Promise.all([readFile(source, 'utf8'), readFile(server, 'utf8')]);
  assert.ok(orders.includes('fields: {'));
  assert.ok(auth.includes('editor: ({ actor }) => actor ? {} : false'));
  await writeFile(
    source,
    orders.replace(
      'fields: {',
      `fields: {
    seat: { type: 'integer', writable: true, required: true },
    priority: { type: 'boolean', writable: true },
    `,
    ),
  );
  await writeFile(
    server,
    auth.replace(
      'editor: ({ actor }) => actor ? {} : false',
      "editor: ({ actor }) => actor ? { writable: ['note', 'seat'] } : false",
    ),
  );
}

async function files(directory: string) {
  const hashes: Record<string, string> = {};
  async function visit(folder: string) {
    for (const item of await readdir(join(directory, folder), { withFileTypes: true })) {
      if (item.name === 'node_modules' || item.name === '.srijika') continue;
      const path = join(folder, item.name);
      if (item.isDirectory()) await visit(path);
      else {
        assert.ok(item.isFile());
        hashes[path] = digest(await readFile(join(directory, path)));
      }
    }
  }
  await visit('');
  return hashes;
}

function history(api: string) {
  const db = new DatabaseSync(join(api, '.srijika/local-db/data.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare('SELECT id, checksum FROM srijika_migrations ORDER BY id').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.['id'], '000001');
    assert.match(String(rows[0]?.['checksum']), /^[a-f0-9]{64}$/u);
    return rows;
  } finally {
    db.close();
  }
}

interface Output {
  directory: string;
  serverDirectory: string;
  breakingChanges: unknown[];
}

async function contract(cli: Tool, api: string, previous?: string) {
  const args = previous ? ['--previous', previous, '--target', 'typescript'] : [];
  const output = cli.backend('export', api, '--json', ...args) as Output;
  assert.deepEqual(output.breakingChanges, []);
  assert.match(output.directory, /^\.srijika\/generated\/contracts\/[a-f0-9]{64}$/u);
  assert.match(output.serverDirectory, /^\.srijika\/generated\/database\/[a-f0-9]{64}$/u);
  const path = join(api, output.directory);
  const [schema, rows] = await Promise.all([
    readFile(join(path, 'contract.json')),
    readFile(join(api, output.serverDirectory, 'rows.ts')),
  ]);
  return {
    schema: digest(schema),
    rows: digest(rows),
    sources: [join(path, 'client.ts'), join(api, output.serverDirectory, 'rows.ts')],
    previous: output.directory + '/contract.json',
    client: join(path, 'client.mjs'),
  };
}

async function generate(cli: Tool, api: string) {
  const preview = () =>
    cli.backend('generate', api, '--target', 'typescript', '--json') as {
      planId: string;
      changes: { path: string; kind: string }[];
    };
  const plan = preview();
  assert.ok(plan.changes.some((c) => c.path === 'orders.ts' && c.kind === 'create'));
  assert.ok(plan.changes.every((c) => c.kind === 'create'));
  cli.backend('generate', api, '--target', 'typescript', '--apply', plan.planId, '--json');
  const current = preview();
  assert.equal(current.changes.length, plan.changes.length);
  assert.ok(current.changes.every((c) => c.kind === 'unchanged'));
  const order = join(api, '.srijika/generated/backend/typescript/orders.ts');
  assert.match(await readFile(order, 'utf8'), /"seat": number;/u);
  return order;
}

async function origin() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address();
  await new Promise<void>((done) => listener.close(() => done()));
  assert.ok(address && typeof address === 'object');
  return 'http://127.0.0.1:' + address.port;
}

async function serve<T>(cli: Tool, api: string, run: (url: string) => Promise<T>) {
  const url = await origin();
  const child = spawn(
    process.execPath,
    [cli.file, 'backend', 'serve', api, '--port', new URL(url).port],
    {
      cwd: api,
      env: { HOST: '127.0.0.1', PATH: '', SRIJIKA_LOCAL_HTTP: '1' },
      stdio: 'ignore',
    },
  );
  const exit = new Promise<number | null>((done) => {
    child.once('error', () => done(null));
    child.once('close', done);
  });
  try {
    for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) {
      const result = await fetch(url + '/api/_modules/auth/status', {
        signal: AbortSignal.timeout(2000),
        redirect: 'error',
      }).catch(() => undefined);
      if (result) {
        await result.body?.cancel();
        assert.equal(result.status, 200);
        return await run(url);
      }
      await wait(100);
    }
    throw new Error('The local upgrade API did not start.');
  } finally {
    child.kill('SIGTERM');
    const stop = setTimeout(() => child.kill('SIGKILL'), 8000);
    const code = await exit;
    clearTimeout(stop);
    assert.equal(code, 0, 'The local upgrade API must stop cleanly.');
  }
}

async function request(url: string, path: string, expected: number, cookie = '', body?: object) {
  const response = await fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { origin: url, 'content-type': 'application/json', ...(cookie && { cookie }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  assert.equal(response.status, expected, path);
  return response;
}

interface SDK {
  createClient(options: { baseUrl: string; headers: Record<string, string> }): {
    orders: { read(input: { id: string; signal: AbortSignal }): Promise<unknown> };
  };
}

async function readOrder(url: string, client: string, cookie: string, id: string) {
  const module = (await import(pathToFileURL(client).href)) as SDK;
  const api = module.createClient({ baseUrl: url, headers: { cookie } });
  const record = await api.orders.read({ id, signal: AbortSignal.timeout(5000) });
  assert.deepEqual(record, { data: { id, note: 'Window table', seat: 7, priority: null } });
}

const auth = '_modules/auth/';
async function signIn(url: string, password: string) {
  const result = await request(url, auth + 'sign-in', 200, '', { username: 'owner', password });
  await result.body?.cancel();
  const session = result.headers.get('set-cookie')?.split(';')[0] ?? '';
  assert.ok(/^sj_session=[a-f0-9]{64}$/u.test(session), 'Expected a local owner session.');
  return session;
}

async function access(url: string, cookie: string) {
  await (await request(url, 'orders', 403)).body?.cancel();
  await (await request(url, '_admin/capabilities?resource=orders', 200, cookie)).body?.cancel();
  const denied = await request(url, 'orders', 400, cookie, { seat: 7, priority: true });
  assert.deepEqual(await denied.json(), { error: 'Field cannot be written: priority' });
}

async function existing(url: string, api: string, client: string) {
  const setup = (await readFile(join(api, '.srijika/owner-setup.txt'), 'utf8')).trim();
  const password = randomUUID();
  const created = await request(url, auth + 'bootstrap', 200, '', {
    setup,
    username: 'owner',
    password,
  });
  await created.body?.cancel();
  const cookie = await signIn(url, password);
  await access(url, cookie);
  const response = await request(url, 'orders', 201, cookie, { note: 'Window table', seat: 7 });
  const {
    data: { id },
  } = (await response.json()) as { data: { id: string } };
  await readOrder(url, client, cookie, id);
  return { cookie, id, password };
}

async function upgrade(before: Tool, after: Tool, root: string) {
  const shop = join(root, 'shop');
  const api = join(shop, 'apps/api');
  const modules = join(shop, 'node_modules');
  before.backend('workspace', 'create', shop, '--database', 'sqlite', '--apps', 'admin');
  await symlink(before.modules, modules, 'dir');
  await customize(api);
  before.typecheck(api);
  const model = before.backend('check', api, '--json');
  before.backend('migrate', 'plan', api);
  const status = { applied: ['000001'], pending: [] };
  assert.deepEqual(before.backend('migrate', 'apply', api), status);
  const old = await contract(before, api);
  const originalClient = digest(await readFile(old.client));
  const { cookie, id, password } = await serve(before, api, (url) =>
    existing(url, api, old.client),
  );
  const initial = history(api);
  const source = await files(shop);
  await unlink(modules);
  await symlink(after.modules, modules, 'dir');
  after.typecheck(api);
  assert.deepEqual(after.backend('check', api, '--json'), model);
  assert.deepEqual(after.backend('migrate', 'inspect', api), status);
  assert.deepEqual(after.backend('migrate', 'plan', api, '--dry-run'), {
    id: null,
    warnings: [],
    sql: '',
  });
  const updated = await contract(after, api, old.previous);
  assert.equal(updated.schema, old.schema);
  assert.equal(updated.rows, old.rows);
  assert.equal(digest(await readFile(old.client)), originalClient);
  after.checkOutput(...updated.sources, await generate(after, api));
  const upgradedCookie = await serve(after, api, async (url) => {
    const result = await request(url, auth + 'status', 200);
    assert.deepEqual(await result.json(), { data: { setup: false } });
    await access(url, cookie);
    await readOrder(url, old.client, cookie, id);
    const session = await signIn(url, password);
    await readOrder(url, updated.client, session, id);
    return session;
  });
  assert.deepEqual(history(api), initial);
  assert.deepEqual(await files(shop), source);
  await unlink(modules);
  await symlink(before.modules, modules, 'dir');
  before.typecheck(api);
  assert.deepEqual(before.backend('check', api, '--json'), model);
  assert.deepEqual(before.backend('migrate', 'inspect', api), status);
  await serve(before, api, async (url) => {
    await access(url, cookie);
    await readOrder(url, old.client, cookie, id);
    await readOrder(url, updated.client, upgradedCookie, id);
  });
  assert.deepEqual(history(api), initial);
  assert.deepEqual(await files(shop), source);
}

export async function verifyUpgrade(cli: string, work: string): Promise<void> {
  assert.ok(isAbsolute(cli) && isAbsolute(work));
  for (const baseline of baselines) {
    const root = await mkdtemp(join(work, 'fixture-'));
    try {
      const before = await tool(await installBaseline(root, baseline), root);
      const after = await tool(cli, root);
      assert.equal(before.version, baseline.version);
      assert.notEqual(after.version, before.version);
      assert.notEqual(digest(await readFile(after.file)), digest(await readFile(before.file)));
      await upgrade(before, after, root);
      console.log(
        `Verified ${before.version} upgrade, owner sessions, SQLite history, source and both clients.`,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , cli, work] = process.argv;
  if (!cli || !work)
    throw new Error('Supply absolute paths to the installed CLI and scratch directory.');
  await verifyUpgrade(cli, work);
}
