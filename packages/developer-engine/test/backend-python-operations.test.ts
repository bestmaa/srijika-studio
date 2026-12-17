import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { pythonGenerator } from '../src/backend/python-generator.js';
import { inspectPythonTypes } from '../src/backend/python-types.js';
import { checkOrders } from './compatibility/orders.js';
import { server } from './python-wsgi.js';

const uuid: unknown = expect.stringMatching(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u);
const selected = process.env['SRIJIKA_TEST_PYTHON'];
const python = selected === '1' ? 'python3' : selected;
const local = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const example = local('../../../examples/python-operations/');

async function prepare() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'python-operations-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await Promise.all(
    ['src', 'srijika.bindings.json'].map((name) =>
      cp(join(example, name), join(root, name), { recursive: true }),
    ),
  );
  const plan = await planBackendGeneration(root, pythonGenerator);
  await applyBackendGeneration(root, plan.planId, pythonGenerator);
  return { root, output: join(root, plan.directory) };
}

it('checks Python operation ownership and binding types before serving', async () => {
  const { root } = await prepare();
  const checker = local('../node_modules/pyright/index.js');
  const [architecture, types] = await Promise.all([
    inspectBackendArchitecture(root, 'python'),
    inspectPythonTypes(root, checker),
  ]);
  expect(architecture.diagnostics).toEqual([]);
  expect(architecture.files.every((file) => file.meaningfulLines <= 28)).toBe(true);
  expect(types.diagnostics).toEqual([]);
}, 120000);

it.runIf(!!python)(
  'enforces scopes, rollback and concurrent cancellation directly and through a custom adapter',
  async () => {
    const { root, output } = await prepare();
    const adapter = local('../../../examples/python-adapter/src/');
    const { stdout } = await promisify(execFile)(
      python!,
      ['-I', '-B', '-S', local('./python-operations.py'), output, join(root, 'src'), adapter],
      { cwd: root, timeout: 20000 },
    );
    expect(stdout.trim()).toBe('ok');
  },
  30000,
);

interface Client {
  createClient(options: { baseUrl: string; headers: HeadersInit; fetch: typeof fetch }): {
    orders: { list(args: { query: { 'filter.note': string } }): Promise<{ data: unknown[] }> };
  };
}

it.runIf(!!python)(
  'serves the shared Orders contract and generated client on loopback',
  async () => {
    const { root, output } = await prepare();
    const { directory } = await exportBackend(root, undefined, { target: 'python' });
    const sdk = (await import(pathToFileURL(join(root, directory, 'client.mjs')).href)) as Client;
    const child = spawn(python!, ['-I', '-S', '-B', '-u', '-c', server, root, output, '', ''], {
      cwd: root,
      timeout: 30000,
    });
    const closed = once(child, 'close');
    child.stderr.resume();
    try {
      const lines = createInterface({ input: child.stdout });
      const origin = (await lines[Symbol.asyncIterator]().next()).value as string;
      expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
      const baseUrl = origin + '/desk';
      await checkOrders({
        baseUrl,
        readerToken: 'reader',
        editorToken: 'editor',
        username: '',
        password: '',
      });
      const client = (who: string) =>
        sdk.createClient({
          baseUrl: origin,
          headers: { authorization: 'Bearer ' + who },
          fetch(input, init) {
            const url = new URL(input instanceof Request ? input.url : input);
            url.pathname = '/desk' + url.pathname;
            return fetch(url, init);
          },
        });
      const { data } = await client('reader').orders.list({ query: { 'filter.note': 'Alpha' } });
      expect(data).toEqual([
        {
          id: uuid,
          note: 'Alpha',
          status: 'cancelled',
          cancel_count: 1,
          shipping_cents: 110,
        },
      ]);
      const limited = await client('scoped').orders.list({
        query: { 'filter.note': 'Beta updated' },
      });
      expect(limited.data).toEqual([{ id: uuid, note: 'Beta updated' }]);
    } finally {
      child.stdin.end();
      expect(await closed).toEqual([0, null]);
    }
  },
  45000,
);
