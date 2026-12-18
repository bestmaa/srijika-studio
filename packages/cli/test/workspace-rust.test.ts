import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';
import { choices, serveNative } from './workspace-native.js';

const exec = promisify(execFile);
const create = (root: string, ...args: string[]) =>
  runSrijikaCli(['backend', 'workspace', 'create', root, '--target', 'rust', ...args]);

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'starter-rust-')));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return root;
}

it('includes every Rust runtime module in the hybrid starter without invoking Cargo', async () => {
  const root = join(await project(), 'complete');
  expect(await create(root, '--mode', 'hybrid', '--apps', 'admin', '--database', 'postgres')).toBe(
    0,
  );
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  for (const source of [
    'crates/backend-operations/src',
    'crates/backend-identity/src',
    'crates/backend-storage/src',
    'crates/backend-storage/examples',
    'examples/rust-postgres/src',
  ]) {
    const destination = source === 'examples/rust-postgres/src' ? 'apps/api/src' : source;
    const [expected, actual] = await Promise.all([
      readdir(join(repo, source), { recursive: true }),
      readdir(join(root, destination), { recursive: true }),
    ]);
    const modules = (files: string[]) => files.filter((file) => file.endsWith('.rs')).sort();
    expect(modules(actual), source).toEqual(modules(expected));
  }
}, 30000);

it('selects Rust code and locked dependencies independently from the router', async () => {
  const root = await project();
  for (const [mode, adapter] of [
    ['managed', 'none'],
    ['hybrid', 'custom'],
    ['managed', 'starter'],
  ] as const) {
    const dir = join(root, adapter);
    expect(await create(dir, '--mode', mode, '--adapter', adapter)).toBe(0);
    const api = join(dir, 'apps/api');
    const [manifest, lock, routes, files, runtime] = await Promise.all([
      readFile(join(api, 'Cargo.toml'), 'utf8'),
      readFile(join(api, 'Cargo.lock'), 'utf8'),
      readFile(join(api, 'srijika.bindings.json'), 'utf8'),
      readdir(join(api, 'src')),
      readdir(join(dir, 'crates')),
    ]);
    expect(runtime.sort()).toEqual(['backend-operations', 'backend-storage']);
    expect(manifest + lock).not.toContain('srijika-identity');
    expect(files.includes('http')).toBe(adapter === 'starter');
    expect(files.includes('router.rs')).toBe(adapter === 'custom');
    expect(lock.includes('name = "axum"')).toBe(adapter === 'starter');
    expect(routes.includes('orders.cancel')).toBe(mode === 'hybrid');
    expect(routes.includes('/api/tickets/:id')).toBe(mode === 'hybrid');
    expect(await readFile(join(api, 'src/main.rs'), 'utf8')).not.toContain('--managed');
  }
}, 30000);

function run(binary: string, args: string[], input = '') {
  // A denied request must never try to open a database connection.
  const options = {
    timeout: 15000,
    env: { PATH: '', DATABASE_URL: 'postgresql://reader@127.0.0.1:1/orders?sslmode=disable' },
  };
  const child = exec(binary, args, options);
  child.child.stdin?.end(input);
  return child;
}

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1')(
  'compiles selected Rust profiles with locked dependencies and dispatches through the custom host and direct API',
  async () => {
    const work = await project();
    const target = join(work, 'target');
    const suffix = process.platform === 'win32' ? '.exe' : '';
    const frames = ['{"method":"GET","path":"/api/orders"}', '{', ''].join('\n');
    const pg = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
    for (const choice of choices) {
      const { mode, adapter, admin } = choice;
      const root = join(work, [mode, adapter, admin ? 'admin' : 'api'].join('-'));
      const args = admin ? ['--apps', 'admin'] : [];
      expect(await create(root, '--mode', mode, '--adapter', adapter, ...args)).toBe(0);
      const cwd = join(root, 'apps/api');
      if (adapter === 'custom') {
        const file = join(cwd, 'src/router.rs');
        const router = await readFile(file, 'utf8');
        const shop = `    if request.path == "/shop" && request.method == "GET" {
        return Reply { status: 204, body: serde_json::Value::Null };
    }
    app.dispatch(request).await`;
        await writeFile(file, router.replace('    app.dispatch(request).await', shop));
      }
      const env = { ...process.env, CARGO_TARGET_DIR: target };
      const cargo = (verb: string) =>
        exec('cargo', [verb, '--locked', '--all-targets', '--quiet'], {
          cwd,
          env,
          timeout: 360000,
        });
      await cargo('test');
      if (mode === 'architecture-only') {
        expect(
          await runSrijikaCli(['backend', 'check', cwd, '--architecture-only', '--target', 'rust']),
        ).toBe(0);
        expect(await readdir(root)).not.toContain('crates');
        expect(await readdir(cwd)).not.toContain('.srijika');
        continue;
      }
      await cargo('build');
      const binary = join(target, 'debug', 'srijika-orders' + suffix);
      const command = admin ? ['--direct', '--managed', cwd] : ['--direct'];
      const { stdout } = await run(binary, command, frames);
      const statuses = stdout
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { status: number }).status);
      expect(statuses).toEqual([403, 400]);
      if (adapter === 'custom') {
        const demo = await run(join(target, 'debug', 'examples', 'custom' + suffix), []);
        expect(demo.stdout.trim()).toBe('403');
      }
      if (pg) await serveNative({ work: root, api: cwd }, choice, binary, pg, 'rust');
    }
  },
  720000,
);
