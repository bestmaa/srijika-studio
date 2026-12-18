import { execFile, spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { pythonWsgi } from '../src/backend/python-wsgi.js';
import { generatePythonOrders } from './python-orders.js';
import { checkLifecycle, server } from './python-wsgi.js';

const executable = process.env['SRIJIKA_TEST_PYTHON'];
const python = executable === '1' || !executable ? 'python3' : executable;
const flask = process.env['SRIJIKA_TEST_FLASK'];
const example = fileURLToPath(new URL('../../../examples/python-wsgi/', import.meta.url));

it('keeps WSGI optional and free of framework imports', () => {
  expect(pythonWsgi).toContain('from .adapter import');
  expect(pythonWsgi).not.toMatch(
    /\b(?:flask|werkzeug|django|asyncio|Any)\b|#\s*(?:type|pyright):/iu,
  );
});

it.runIf(!!executable)(
  'rejects incompatible callbacks before serving and drains even after errors',
  async () => {
    const { root, output } = await generatePythonOrders();
    const { stdout } = await promisify(execFile)(
      python,
      ['-I', '-S', '-B', '-c', checkLifecycle, root, output],
      { cwd: root, timeout: 15000 },
    );
    expect(stdout.trim()).toBe('ok');
  },
  30000,
);

type Order = { id: string; note: string };
type Result = { data: Order };
interface Orders {
  create(args: { input: { note: string; paid?: boolean } }): Promise<Result>;
  read(args: { id: string }): Promise<Result>;
  list(args: { query: { 'filter.note': string } }): Promise<{ data: Order[] }>;
  cancel(args: { id: string; input: { reason: string } }): Promise<Result>;
  delete(args: { id: string }): Promise<void>;
}
interface Client {
  createClient(options: { baseUrl: string; headers: HeadersInit; fetch: typeof fetch }): {
    orders: Orders;
  };
}

async function exercise(sdk: Client, baseUrl: string, mounted: boolean) {
  const prefix = '/desk';
  function client(headers: HeadersInit) {
    return sdk.createClient({
      baseUrl,
      headers,
      fetch: (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        url.pathname = prefix + url.pathname;
        return fetch(url, init);
      },
    }).orders;
  }
  if (mounted) expect(await (await fetch(baseUrl + '/')).text()).toBe('Storefront');
  const url = baseUrl + prefix + '/api/orders';
  expect((await fetch(baseUrl + '/desk-other/api/orders')).status).toBe(404);
  expect((await fetch(url, { method: 'PUT' })).status).toBe(405);
  await expect(client({}).list({ query: { 'filter.note': 'Lunch' } })).rejects.toMatchObject({
    status: 403,
  });
  const headers = { 'content-type': 'application/json', authorization: 'Bearer demo' };
  for (const [body, error] of [
    ['{"note":', 'Invalid input.'],
    ['{"note":"a","note":"b"}', 'Invalid input.'],
    ['{"note":null}', 'Invalid value for note.'],
  ] as const) {
    const bad = await fetch(url, { method: 'POST', headers, body });
    expect(bad.status).toBe(400);
    expect(bad.headers.get('cache-control')).toContain('no-store');
    expect(await bad.json()).toEqual({ error });
  }
  const orders = client({ authorization: 'Bearer demo' });
  const notes = ['Lunch & tea', 'Rice', 'Soup', 'Chai'];
  const results = await Promise.all(notes.map((note) => orders.create({ input: { note } })));
  expect(new Set(results.map(({ data }) => data.id)).size).toBe(notes.length);
  const { data } = results[0]!;
  expect((await orders.list({ query: { 'filter.note': 'Lunch & tea' } })).data).toEqual([data]);
  const { id } = data;
  expect((await orders.read({ id })).data.note).toBe('Lunch & tea');
  const locked = (await orders.create({ input: { note: 'Settled', paid: true } })).data.id;
  await expect(
    orders.cancel({ id: locked, input: { reason: 'Already paid' } }),
  ).rejects.toMatchObject({ status: 409 });
  expect((await orders.read({ id: locked })).data.note).toBe('Settled');
  const updated = await orders.cancel({ id, input: { reason: 'Changed plans' } });
  expect(updated.data.note).toBe('Cancelled');
  expect(updated.data).not.toHaveProperty('internal_note');
  await expect(orders.delete({ id })).resolves.toBeUndefined();
  await expect(orders.read({ id })).rejects.toMatchObject({ status: 404 });
  if (mounted) expect(await (await fetch(baseUrl + '/')).text()).toBe('Storefront');
}

for (const integration of ['plain', 'Flask'] as const) {
  const mounted = integration === 'Flask';
  it.runIf(!!executable && (!mounted || !!flask))(
    'serves the generated client on ' + integration + ' WSGI',
    async () => {
      if (mounted && !isAbsolute(flask!))
        throw new Error('Set SRIJIKA_TEST_FLASK to an absolute directory.');
      const { root, output } = await generatePythonOrders();
      const artifacts = await exportBackend(root, undefined, { target: 'python' });
      const sdk = (await import(
        pathToFileURL(join(root, artifacts.directory, 'client.mjs')).href
      )) as Client;
      const child = spawn(
        python,
        ['-I', '-S', '-B', '-u', '-c', server, root, output, example, mounted ? flask! : ''],
        { cwd: root, timeout: 20000 },
      );
      let log = '',
        address = '';
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        log += chunk;
      });
      const closed = new Promise<number | null>((resolve) => child.once('close', resolve));
      const ready = new Promise<string>((resolve, reject) => {
        child.once('error', reject);
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          address += chunk;
          if (address.includes('\n')) resolve(address.split('\n')[0]!.trim());
        });
        child.once('close', () => reject(new Error('WSGI startup failed. ' + log)));
      });
      try {
        const origin = await ready;
        expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
        await exercise(sdk, origin, mounted);
      } finally {
        if (!child.stdin.destroyed) child.stdin.end();
        const code = await closed;
        expect(code, log).toBe(0);
        expect(address.trim().split('\n').at(-1)).toBe('closed');
      }
    },
    30000,
  );
}
