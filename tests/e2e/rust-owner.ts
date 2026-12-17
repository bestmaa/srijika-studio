import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { chromium, expect, type Page } from '@playwright/test';
import type * as Team from './rust-team.js';

const binary = process.argv[2];
const go = process.argv[3] === '--go';
const target = go ? 'Go' : 'Rust';
const dbSecret = randomUUID();
const pgPort = await port();
const pg = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
assert(binary && pg, 'Set SRIJIKA_TEST_POSTGRES_BIN and supply the srijika-orders binary.');
const execute = promisify(execFile);
const cli = resolve(import.meta.dirname, '../../packages/cli');
const script = join(cli, 'dist/cli.mjs');
const executable = await realpath(binary);
await Promise.all([access(script), access(chromium.executablePath())]);
const root = await realpath(await mkdtemp(join(tmpdir(), 'rust-owner-')));
const shop = join(root, 'shop');
const api = join(shop, 'apps/api');
const admin = join(shop, 'apps/admin');
const data = join(root, 'pg');
const env = {
  HOME: process.env['HOME'],
  PATH: process.env['PATH'],
  npm_config_offline: process.env['npm_config_offline'],
  NEXT_TELEMETRY_DISABLED: '1',
};
let phase = 'workspace creation';

async function alignResources() {
  const source = resolve(import.meta.dirname, '../../examples/rust-postgres/src/features');
  const features = join(api, 'src/features');
  for (const resource of ['items', 'orders']) {
    const path = join(resource, resource + '.resource.ts');
    await mkdir(join(features, resource), { recursive: true });
    await copyFile(join(source, path), join(features, path));
  }
  const manifest = 'srijika.bindings.json';
  const { routes } = JSON.parse(await readFile(resolve(source, '../..', manifest), 'utf8')) as {
    routes: unknown;
  };
  await writeFile(join(api, manifest), JSON.stringify({ version: 1, routes }), { flag: 'wx' });
  const cancel = join(features, 'orders/operations/cancel');
  await mkdir(cancel, { recursive: true });
  // Only the declaration is needed for the TypeScript inspection. Rust executes the action.
  await writeFile(join(cancel, 'cancel.action.ts'), 'export declare function cancel(): never;\n');
  const { stdout } = await execute(process.execPath, [script, 'backend', 'export', api, '--json'], {
    cwd: root,
    env,
  });
  const { directory, files } = JSON.parse(stdout) as { directory: string; files: string[] };
  for (const file of files) {
    await copyFile(join(api, directory, file), join(shop, 'packages/api-client', file));
  }
}

async function build() {
  await execute(
    process.execPath,
    [script, 'backend', 'workspace', 'create', shop, '--database', 'postgres', '--apps', 'admin'],
    { cwd: root, env },
  );
  phase = 'public client export';
  await alignResources();
  const manifest = join(api, 'package.json');
  const pkg = JSON.parse(await readFile(manifest, 'utf8')) as {
    devDependencies: Record<string, string>;
  };
  pkg.devDependencies['@srijika/cli'] = 'link:' + cli;
  await writeFile(manifest, JSON.stringify(pkg));
  const options = { cwd: shop, env, timeout: 180_000 };
  phase = 'admin dependency installation';
  await execute('pnpm', ['--filter', 'admin...', 'install', '--ignore-scripts'], options);
  phase = 'Next admin build';
  await execute('pnpm', ['--filter', 'admin', 'build'], options);
}

function database(user: string) {
  if (go && user === 'identity_app')
    return (
      'postgresql://identity_app:' + dbSecret + '@127.0.0.1:' + pgPort + '/postgres?sslmode=disable'
    );
  return 'postgresql://' + user + '@/postgres?host=' + encodeURIComponent(data) + '&port=' + pgPort;
}

async function migrate(bin: string) {
  const options = { cwd: shop, env: { ...env, MIGRATION_DATABASE_URL: database('postgres') } };
  for (const step of ['plan', 'apply']) {
    await execute(process.execPath, [script, 'backend', 'migrate', step, api], options);
  }
  const grants = `
    CREATE ROLE identity_app LOGIN PASSWORD '${dbSecret}';
    GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO identity_app;
    GRANT SELECT ON srijika_meta.migrations TO identity_app;
    GRANT SELECT ON ALL TABLES IN SCHEMA srijika_data TO identity_app;
    GRANT INSERT, UPDATE ON srijika_data.accounts, srijika_data.departments,
      srijika_data.roles, srijika_data.orders TO identity_app;
    GRANT INSERT, DELETE ON srijika_data.sessions, srijika_data.activity,
      srijika_data.permissions, srijika_data.memberships TO identity_app;
    GRANT INSERT, UPDATE, DELETE ON srijika_data.recoverykeys, srijika_data.items TO identity_app;`;
  const sql = join(root, 'grants.sql');
  await writeFile(sql, grants, { mode: 0o600, flag: 'wx' });
  await execute(
    join(bin, 'psql'),
    [
      '-X',
      '-h',
      data,
      '-p',
      String(pgPort),
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-f',
      sql,
    ],
    { env },
  );
}

async function port() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  await new Promise<void>((done) => server.close(() => done()));
  assert(address && typeof address !== 'string');
  return address.port;
}

async function stop(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'close');
  child.kill();
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    await closed;
  } finally {
    clearTimeout(timer);
  }
}

async function exercise(page: Page, url: string, origin: string) {
  const username = 'owner-' + randomUUID();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const signIn = button('Sign in');
  async function setPassword(action: string) {
    const password = randomUUID();
    await field('Username').fill(username);
    await field('New password').fill(password);
    await field('Confirm password').fill(password);
    await button(action).click();
    const code = await page.locator('.backup').innerText();
    assert(code.trim());
    await page.getByRole('link', { name: 'Continue to sign in' }).click();
    await signIn.waitFor();
    return { password, code };
  }
  async function verifySession(password: string, manage = false) {
    await field('Username').fill(username);
    await field('Password').fill(password);
    await signIn.click();
    await page.getByRole('heading', { name: 'Resources', exact: true }).waitFor();
    const cookie = (await page.context().cookies()).find((c) => c.name === 'srijika-admin-user');
    assert(cookie && cookie.httpOnly && cookie.secure && cookie.sameSite === 'Strict');
    assert.equal(cookie.path, '/admin');
    const identity = async () => {
      const response = await fetch(origin + '/api/_modules/auth/me', {
        headers: { cookie: 'sj_session=' + cookie.value },
        redirect: 'error',
      });
      await response.arrayBuffer();
      return response.status;
    };
    assert.equal(await identity(), 200);
    if (manage) {
      phase = 'team access';
      const path = new URL('./rust-team.ts', import.meta.url);
      const { exerciseTeam } = (await import(path.href)) as typeof Team;
      await exerciseTeam(page, url, origin, (step) => {
        phase = step;
      });
      phase = 'sign-out after permission changes';
    }
    await button('Sign out').click();
    await signIn.waitFor();
    assert.equal(await identity(), 401);
  }
  phase = 'setup screen';
  page.setDefaultTimeout(12_000);
  await page.goto(url);
  await page.getByRole('heading', { name: 'Create your first owner' }).waitFor();
  const proof = join(api, '.srijika/owner-setup.txt');
  await field('Installation code').fill((await readFile(proof, 'utf8')).trim());
  phase = 'owner registration';
  const first = await setPassword('Create owner');
  await assert.rejects(access(proof), { code: 'ENOENT' });
  phase = 'owner session and sign-out';
  await verifySession(first.password);
  phase = 'owner recovery';
  await button('Forgot password?').click();
  await field('Recovery code').fill(first.code);
  const second = await setPassword('Reset password');
  assert(first.code !== second.code);
  phase = 'recovered session and sign-out';
  await verifySession(second.password, true);
}

async function runAdmin(origin: string) {
  phase = 'admin startup';
  const number = String(await port());
  const host = '127.0.0.1:' + number;
  const url = 'http://' + host + '/admin';
  const next = spawn(
    process.execPath,
    [
      join(admin, 'node_modules/next/dist/bin/next'),
      'start',
      '--hostname',
      '127.0.0.1',
      '--port',
      number,
    ],
    {
      cwd: admin,
      stdio: 'ignore',
      env: { ...env, API_ORIGIN: origin, SRIJIKA_ADMIN_HOST: host, SRIJIKA_ADMIN_ENABLED: 'true' },
    },
  );
  try {
    await expect
      .poll(
        async () => {
          const response = await fetch(url).catch(() => null);
          await response?.arrayBuffer();
          return response?.status;
        },
        { timeout: 30_000 },
      )
      .toBe(200);
    phase = 'browser launch';
    const browser = await chromium.launch();
    try {
      await exercise(await browser.newPage(), url, origin);
    } finally {
      await browser.close();
    }
  } finally {
    await stop(next);
  }
}

async function runHost() {
  phase = target + ' host startup';
  const child = spawn(executable, ['--port', '0', '--managed', api], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: '', DATABASE_URL: database('identity_app'), SRIJIKA_ADMIN_ENABLED: 'true' },
  });
  try {
    const output = createInterface({ input: child.stdout });
    const [origin] = (await once(output, 'line', { signal: AbortSignal.timeout(10_000) })) as [
      string,
    ];
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/u);
    await runAdmin(origin);
  } finally {
    await stop(child);
  }
}

const control = join(pg, 'pg_ctl');
try {
  await build();
  phase = 'PostgreSQL startup';
  await execute(
    join(pg, 'initdb'),
    [
      '-D',
      data,
      '-U',
      'postgres',
      '--auth-local=trust',
      '--auth-host=scram-sha-256',
      '--no-locale',
    ],
    {
      env,
    },
  );
  await execute(
    control,
    [
      '-D',
      data,
      '-l',
      join(root, 'server.log'),
      '-o',
      '-c listen_addresses=' + (go ? '127.0.0.1' : "''") + ' -k . -p ' + pgPort,
      '-w',
      'start',
    ],
    { env },
  );
  phase = 'database migrations';
  await migrate(pg);
  await runHost();
} catch {
  // Browser diagnostics can contain installation proofs, recovery codes and passwords.
  throw new Error(target + ' owner check failed during ' + phase + '.');
} finally {
  if (existsSync(join(data, 'postmaster.pid'))) {
    await execute(control, ['-D', data, '-w', 'stop'], { env });
  }
  await rm(root, { recursive: true, force: true });
}
console.log(target + ' owner setup, session revocation, recovery and team permissions passed.');
