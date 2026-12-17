import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { generatePythonOrders } from './python-orders.js';

const selected = process.env['SRIJIKA_TEST_PYTHON'];
const python = selected === '1' ? 'python3' : selected;
const local = (name: string) => fileURLToPath(new URL(name, import.meta.url));
type Project = Awaited<ReturnType<typeof generatePythonOrders>>;

it('keeps the generated Python service independent of optional HTTP packages', async () => {
  const { output } = await generatePythonOrders();
  const [metadata, init, host] = await Promise.all([
    readFile(join(output, 'pyproject.toml'), 'utf8'),
    readFile(join(output, 'srijika_service', '__init__.py'), 'utf8'),
    readFile(join(output, 'srijika_service', 'asgi.py'), 'utf8'),
  ]);
  expect(metadata).toMatch(/^dependencies\s*=\s*\[\]/mu);
  expect(init).not.toContain('import Asgi');
  expect(host).toContain('class Asgi:');
  expect(host).not.toMatch(/uvicorn|starlette|fastapi/iu);
});

it.runIf(!!python)(
  'checks the ASGI protocol, shutdown, disconnects and rollback without a framework',
  async () => {
    const { root, output } = await generatePythonOrders();
    const { stdout } = await promisify(execFile)(
      python!,
      ['-I', '-S', '-B', local('./python-asgi-contract.py'), output, join(root, 'src')],
      { cwd: root, timeout: 17000 },
    );
    expect(stdout.trim()).toBe('ok');
  },
  24000,
);

interface Order {
  data: { id: string; note: string; paid: boolean; amount: number | null; placed: string | null };
}
interface Orders {
  create(args: { input: { note: string; paid: boolean } }): Promise<Order>;
  read(args: { id: string }): Promise<Order>;
  list(args: { query: { 'filter.note'?: string } }): Promise<unknown>;
  update(args: { id: string; input: { paid: boolean } }): Promise<Order>;
  delete(args: { id: string }): Promise<void>;
  cancel(args: { id: string; input: { reason: string } }): Promise<Order>;
}
interface Client {
  createClient(settings: { baseUrl: string; headers: () => HeadersInit; fetch: typeof fetch }): {
    orders: Orders;
  };
}

async function verifyClient(client: Client, origin: string) {
  let headers: HeadersInit = {};
  const baseUrl = 'https://orders.example';
  const { orders } = client.createClient({
    baseUrl,
    headers: () => headers,
    fetch(input, init) {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.origin !== baseUrl) throw new Error('Unexpected generated client URL.');
      return fetch(new Request(origin + '/shop' + url.pathname + url.search, request), {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
        redirect: 'error',
      });
    },
  });
  const input = { note: 'चाय & coffee + 50% /?#', paid: false };
  await expect(orders.create({ input })).rejects.toMatchObject({ status: 403 });
  headers = { authorization: 'Bearer demo' };
  const created = await orders.create({ input });
  const { id } = created.data;
  expect(created.data).toEqual({ id, ...input, amount: null, placed: null });
  expect(await orders.read({ id })).toEqual(created);
  expect(await orders.list({ query: { 'filter.note': input.note } })).toEqual({
    data: [created.data],
    page: { limit: 25, offset: 0, hasMore: false },
  });
  const paid = await orders.update({ id, input: { paid: true } });
  await expect(orders.cancel({ id, input: { reason: 'private' } })).rejects.toMatchObject({
    status: 409,
  });
  expect(await orders.read({ id })).toEqual(paid);
  await orders.update({ id, input: { paid: false } });
  expect(await orders.cancel({ id, input: { reason: 'private' } })).toEqual({
    data: { ...created.data, note: 'Cancelled' },
  });
  await orders.delete({ id });
  await expect(orders.read({ id })).rejects.toMatchObject({ status: 404 });
  const response = await fetch(origin + '/shop/api/%6frders', {
    headers,
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
  });
  expect(response.status).toBe(404);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  await response.body?.cancel();
}

async function host({ output, root }: Project, mode: string, client: Client) {
  const example = local('../../../examples/python-asgi/');
  const child = spawn(
    python!,
    ['-I', '-B', local('./python-asgi-host.py'), output, join(root, 'src'), example, mode],
    {
      cwd: root,
      timeout: 20000,
      killSignal: 'SIGKILL',
    },
  );
  const closed = once(child, 'close');
  child.stderr.resume();
  try {
    const lines = createInterface({ input: child.stdout });
    let port = 0;
    for await (const line of lines) {
      port = Number(line);
      break;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error('ASGI example failed to start. Check the optional host requirements.');
    await verifyClient(client, 'http://127.0.0.1:' + port);
  } finally {
    child.stdin.end();
    expect(await closed).toEqual([0, null]);
  }
}

it.runIf(!!python && process.env['SRIJIKA_TEST_ASGI'] === '1')(
  'uses one generated Orders client with the minimal ASGI and Starlette examples',
  async () => {
    const project = await generatePythonOrders();
    const { directory } = await exportBackend(project.root, undefined, { target: 'python' });
    const client = (await import(
      pathToFileURL(join(project.root, directory, 'client.mjs')).href
    )) as Client;
    await host(project, 'minimal', client);
    await host(project, 'mounted', client);
  },
  48000,
);
