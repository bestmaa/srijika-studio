import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { chromium, expect, type Browser } from '@playwright/test';
import type * as Panel from './static-admin-browser.js';

const execute = promisify(execFile);
const script =
  process.env['SRIJIKA_RELEASE_CLI'] ??
  resolve(import.meta.dirname, '../../packages/cli/dist/cli.mjs');
const panel = (await import(
  new URL('./static-admin-browser.ts', import.meta.url).href
)) as typeof Panel;
const targets = ['typescript', 'go', 'rust'] as const;
type Target = (typeof targets)[number];
const selected = process.argv[2];
assert(
  process.argv.length <= 3 && (!selected || targets.some((t) => t === selected)),
  'Expected an optional target: typescript, go or rust.',
);
let phase = '';
function step(label: string) {
  phase = label;
}

async function build(root: string, target: Target) {
  const workspace = join(root, 'shop');
  const api = join(workspace, 'apps/api');
  const dist = join(root, 'dist');
  const marker = randomUUID();
  const env = {
    HOME: process.env['HOME'],
    PATH: process.env['PATH'],
    ORDERS_READ_TOKEN: marker,
    SRIJIKA_EDITOR_TOKEN: marker,
  };
  const cli = (...args: string[]) =>
    execute(process.execPath, [script, 'backend', ...args], { cwd: root, env, timeout: 60_000 });
  step('workspace creation');
  await cli(
    'workspace',
    'create',
    workspace,
    '--target',
    target,
    '--database',
    'sqlite',
    '--apps',
    'admin',
  );
  if (target === 'typescript') {
    const path = join(api, 'src/features/orders/orders.resource.ts');
    const resource = await readFile(path, 'utf8');
    await writeFile(
      path,
      resource.replace(
        'fields: {',
        "fields: {paid:{type:'boolean',writable:true},details:{type:'text',writable:true},",
      ),
    );
  }
  step('SQLite migration');
  await cli('migrate', 'plan', api, '--target', target);
  await cli('migrate', 'apply', api);
  step('static production build');
  await cli(
    'admin',
    'build',
    workspace,
    '--out',
    dist,
    '--mount',
    panel.mount,
    '--brand',
    panel.brand,
  );
  for (const file of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const bytes = await readFile(join(file.parentPath, file.name));
    assert(!bytes.includes(marker) && !bytes.includes(root));
  }
  const options = { cwd: workspace, timeout: 420_000 };
  let binary = process.execPath;
  if (target === 'go') {
    step('Go build');
    binary = join(root, 'orders');
    await execute('go', ['build', '-mod=readonly', '-o', binary, './apps/api/cmd/orders'], {
      ...options,
      env: { ...process.env, CGO_ENABLED: '1', GOWORK: join(workspace, 'go.work') },
    });
  } else if (target === 'rust') {
    step('Rust build');
    const out = join(root, 'target');
    await execute(
      'cargo',
      ['build', '--locked', '--manifest-path', 'apps/api/Cargo.toml', '--target-dir', out],
      options,
    );
    binary = join(out, 'debug', 'srijika-orders');
  }
  return { workspace, api, binary, dist, target };
}

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  await new Promise<void>((done) => server.close(() => done()));
  assert(address && typeof address !== 'string');
  return String(address.port);
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const done = once(child, 'exit');
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 12_000);
  try {
    await done;
  } finally {
    clearTimeout(timer);
  }
}

async function exercise(
  browser: Browser,
  project: Awaited<ReturnType<typeof build>>,
  enabled: boolean,
) {
  const { workspace, api, binary, dist, target } = project;
  step(enabled ? 'enabled host startup' : 'disabled host startup');
  const native = target !== 'typescript';
  const port = native ? '0' : await freePort();
  const args = native
    ? ['--port', port, '--managed', api]
    : [script, 'backend', 'serve', api, '--port', port];
  const child = spawn(binary, args, {
    cwd: workspace,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      PATH: native ? '' : process.env['PATH'],
      SRIJIKA_ADMIN_ENABLED: String(enabled),
      SRIJIKA_ADMIN_DIST: dist,
      SRIJIKA_LOCAL_HTTP: '1',
    },
  });
  try {
    const running = async () => {
      if (native) {
        const lines = createInterface({ input: child.stdout });
        const [origin] = (await once(lines, 'line', { signal: AbortSignal.timeout(15_000) })) as [
          string,
        ];
        assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/u);
        return origin;
      }
      const origin = 'http://127.0.0.1:' + port;
      await expect
        .poll(
          async () => {
            const response = await fetch(origin + '/api/orders').catch(() => null);
            await response?.arrayBuffer();
            return response?.status;
          },
          { timeout: 15_000 },
        )
        .toBe(403);
      return origin;
    };
    const origin = await Promise.race([
      running(),
      once(child, 'exit').then(() => {
        throw new Error('Unexpected host exit.');
      }),
    ]);
    const page = await browser.newPage();
    try {
      page.setDefaultTimeout(10_000);
      const proof = join(api, '.srijika/owner-setup.txt');
      if (enabled) await panel.exercise(page, origin, proof, step, target === 'typescript');
      else {
        step('disabled admin');
        await panel.disabled(page, origin);
        await assert.rejects(access(proof), { code: 'ENOENT' });
      }
    } finally {
      await page.context().close();
    }
  } finally {
    await stop(child);
  }
}

function failure(target: Target, error: unknown): never {
  // Browser action logs may contain temporary credentials or installation codes.
  const location =
    error instanceof Error
      ? error.stack?.match(/static-admin(?:-browser|-graph|-navigation|-note)?\.ts:\d+:\d+/u)?.[0]
      : undefined;
  const source = location ? ' at ' + location : '';
  throw new Error('Static admin failed for ' + target + ' during ' + phase + source + '.');
}

await Promise.all([access(script), access(chromium.executablePath())]);
const browser = await chromium.launch();
try {
  for (const target of targets) {
    if (selected && selected !== target) continue;
    const root = await realpath(await mkdtemp(join(tmpdir(), 'static-admin-')));
    try {
      const project = await build(root, target);
      await exercise(browser, project, false);
      await exercise(browser, project, true);
      console.log('Static admin browser checks passed for ' + target);
    } catch (error) {
      failure(target, error);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
