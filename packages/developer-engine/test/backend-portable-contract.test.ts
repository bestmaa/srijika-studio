import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { expect, it, onTestFinished } from 'vitest';
import { createNodeHost } from '../../../examples/node-http/host.js';
import { loadRuntimeBindings, startBackendAdapter } from '../src/backend/adapter.js';
import { initializeBackend } from '../src/backend/database.js';
import { exportBackend } from '../src/backend/export.js';
import { createHonoHost } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';

const resource = `export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    note: { type: 'text', required: true, writable: true, filter: true },
    amount: { type: 'integer', required: true, writable: true, sort: true },
    placed: { type: 'timestamp', writable: true },
    internal_note: { type: 'text', private: true },
  },
  operations: {
    list: { policy: 'staff' }, read: { policy: 'staff' },
    create: { policy: 'staff' }, update: { policy: 'staff' },
    preview: { policy: 'staff', input: { quantity: { type: 'integer', required: true } } },
  },
};`;
const action = 'src/features/orders/operations/preview/handler.';
const access = 'src/shared/access/index.';
const profile = {
  typescript: 'ts',
  rust: 'rs',
  go: 'go',
  python: 'py',
} as const;

function bindings(ext: string) {
  return {
    providers: { authenticate: { file: access + ext, symbol: 'IdentifyActor' } },
    policies: { staff: { file: access + ext, symbol: 'CheckEmployee' } },
    actions: { 'orders.preview': { file: action + ext, symbol: 'ProposeQuantity' } },
  };
}

const policy = `import type { Call } from '@srijika/cli/backend';
export function IdentifyActor(request: Request) {
  return request.headers.get('authorization');
}
export function CheckEmployee({ actor, operation }: Call) {
  if (actor !== 'editor' && !(actor === 'reader' && ['read', 'list'].includes(operation))) return false;
  return { where: { internal_note: 'private value' } };
}`;
const preview = `import type { ActionContext } from '@srijika/cli/backend';
export async function ProposeQuantity({row,input}: ActionContext) {
  return { ...row, amount: input['quantity'] };
}`;
const server = `import { IdentifyActor, CheckEmployee } from './${access}ts';
import { ProposeQuantity } from './${action}ts';
export default {
  authenticate: IdentifyActor, providers: { IdentifyActor },
  policies: { CheckEmployee }, actions: { ProposeQuantity },
};`;

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'portable-client-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await initializeBackend(root, 'sqlite');
  await Promise.all(
    ['src/features/orders/operations/preview', 'src/shared/access'].map((dir) =>
      mkdir(join(root, dir), { recursive: true }),
    ),
  );
  const targets = Object.fromEntries(
    Object.entries(profile).map(([name, ext]) => [name, bindings(ext)]),
  );
  const routes = [
    {
      access: 'managed',
      method: 'GET',
      path: '/api/internal_orders/:id',
      operation: 'orders.read',
    },
    { access: 'external', method: 'POST', path: '/private_hooks', owner: 'orders' },
  ];
  const files = {
    'package.json': '{"type":"module"}',
    'src/features/orders/orders.resource.ts': resource,
    'srijika.bindings.json': JSON.stringify({ version: 1, targets, routes }),
    'srijika.server.ts': server,
    [access + 'ts']: policy,
    [action + 'ts']: preview,
    [access + 'rs']: 'pub fn IdentifyActor() {}\npub fn CheckEmployee() {}',
    [action + 'rs']: 'pub fn ProposeQuantity() {}',
    [access + 'go']: 'package access\nfunc IdentifyActor() {}\nfunc CheckEmployee() {}',
    [action + 'go']: 'package preview\nfunc ProposeQuantity() {}',
    [access + 'py']: 'def IdentifyActor(): pass\ndef CheckEmployee(): pass',
    [action + 'py']: 'def ProposeQuantity(): pass',
  };
  await Promise.all(
    Object.entries(files).map(([file, source]) => writeFile(join(root, file), source)),
  );
  return root;
}

async function artifacts(root: string, directory: string, files: string[]) {
  const contents = await Promise.all(
    files.map(async (file) => [file, await readFile(join(root, directory, file), 'utf8')] as const),
  );
  return Object.fromEntries(contents);
}

it('exports the same bytes across all binding targets without exposing implementation details', async () => {
  const root = await project();
  const first = await exportBackend(root, undefined, { react: true });
  const baseline = first.directory + '/contract.json';
  const files = await artifacts(root, first.directory, first.files);
  expect(Object.keys(files).sort()).toEqual([
    'client.d.mts',
    'client.mjs',
    'client.ts',
    'contract.json',
    'hooks.ts',
    'openapi.json',
  ]);
  for (const text of Object.values(files)) {
    expect(text).not.toMatch(
      /internal_note|internal_orders|private_hooks|private value|IdentifyActor|CheckEmployee|ProposeQuantity|src\/(shared|features)|srijika\.bindings|registration/,
    );
  }
  expect(files['hooks.ts']).toContain('usePreview');
  expect(files['hooks.ts']).not.toContain('useDelete');
  expect(files['client.d.mts']).not.toContain('"delete"(');
  expect(files['openapi.json']).not.toContain('"delete":');
  expect(files['contract.json']).not.toContain('"delete":');
  const contract: unknown = JSON.parse(files['contract.json']!);
  expect(contract).toHaveProperty('resources.orders.operations.preview', {
    method: 'POST',
    path: '/api/orders/:id/preview',
    policy: 'staff',
    input: { quantity: { type: 'integer', required: true } },
  });
  expect(files['contract.json']).not.toMatch(
    /"(target|bindings|locations|requirements|gateways|capabilities|owner)":/,
  );
  expect(await readFile(join(root, first.serverDirectory, 'rows.ts'), 'utf8')).toContain(
    'internal_note',
  );
  for (const target of ['typescript', 'rust', 'go', 'python'] as const) {
    const next = await exportBackend(root, baseline, { react: true, target });
    expect(next.breakingChanges).toEqual([]);
    expect(next.revision).toBe(first.revision);
    expect(await artifacts(root, next.directory, next.files)).toEqual(files);
    // A fallback to the TypeScript profile could otherwise give the same bytes.
    const file = join(root, action + profile[target]);
    const implementation = await readFile(file, 'utf8');
    await writeFile(file, implementation.replace('ProposeQuantity', 'MissingAction'));
    await expect(exportBackend(root, baseline, { target })).rejects.toThrow(/ProposeQuantity/);
    await writeFile(file, implementation);
  }
});

type Input = { note: string; amount: number; placed?: string | null };
type Order = Required<Input> & { id: string };
type Reply = { data: Order };
type Sdk = {
  createClient(options: { baseUrl: string; headers: () => HeadersInit; fetch: typeof fetch }): {
    orders: {
      create(args: { input: Input }): Promise<Reply>;
      read(args: { id: string }): Promise<Reply>;
      update(args: { id: string; input: Partial<Input> }): Promise<Reply>;
      preview(args: { id: string; input: { quantity: number } }): Promise<Reply>;
      list(args: {
        query: { 'filter.note': string; sort: string; limit: number; offset: number };
      }): Promise<{
        data: Order[];
        page: { offset: number; limit: number; hasMore: boolean };
      }>;
    };
  };
};

async function withHost(
  root: string,
  host: 'Hono' | 'Node',
  run: (origin: string) => Promise<void>,
) {
  const bindings = await loadRuntimeBindings(root);
  const serviceHost = host === 'Hono' ? createHonoHost() : createNodeHost();
  const service = await startBackendAdapter(root, bindings, serviceHost.adapter);
  try {
    if ('origin' in serviceHost) {
      await run(serviceHost.origin());
      return;
    }
    const server = serve({
      fetch: serviceHost.app.fetch,
      hostname: '127.0.0.1',
      port: 0,
      overrideGlobalObjects: false,
    });
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing Hono port.');
      await run('http://127.0.0.1:' + address.port);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    await service.close();
  }
}

it('reuses one generated client and migrated database through a Hono to Node HTTP switch', async () => {
  const root = await project();
  const output = await exportBackend(root, undefined, { target: 'rust' });
  const sdk = (await import(pathToFileURL(join(root, output.directory, 'client.mjs')).href)) as Sdk;
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  let origin = '',
    actor = 'editor';
  const calls: string[] = [];
  const { orders } = sdk.createClient({
    baseUrl: 'https://shop.example',
    headers: () => ({ authorization: actor }),
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const { pathname, search } = new URL(request.url);
      const response = await fetch(new Request(origin + pathname + search, request));
      calls.push([request.method, pathname + search, response.status].join(' '));
      return response;
    },
  });
  expect(Object.keys(orders).sort()).toEqual(['create', 'list', 'preview', 'read', 'update']);
  let previous: Order | undefined;
  for (const host of ['Hono', 'Node'] as const) {
    await withHost(root, host, async (url) => {
      origin = url;
      actor = 'editor';
      if (previous) expect(await orders.read({ id: previous.id })).toEqual({ data: previous });
      calls.length = 0;
      const note = 'चाय & coffee + 50% /?#=' + host;
      const placed = '2026-01-02T00:15:30.456+05:30';
      const input = { note, amount: -2147483648, placed };
      const { data: first } = await orders.create({ input });
      expect(first).toEqual({ ...input, id: first.id, placed: '2026-01-01T18:45:30.456Z' });
      const { data: last } = await orders.create({ input: { note, amount: 2147483647 } });
      expect(last).toEqual({ id: last.id, note, amount: 2147483647, placed: null });
      const query = { 'filter.note': note, sort: '-amount', limit: 1 };
      for (const [offset, record] of [last, first].entries()) {
        expect(await orders.list({ query: { ...query, offset } })).toEqual({
          data: [record],
          page: { limit: 1, offset, hasMore: offset === 0 },
        });
      }
      const id = first.id;
      expect(await orders.preview({ id, input: { quantity: 4 } })).toEqual({
        data: { ...first, amount: 4 },
      });
      expect(await orders.read({ id })).toEqual({ data: first });
      const updated = { ...first, amount: 7 };
      expect(await orders.update({ id, input: { amount: 7 } })).toEqual({ data: updated });
      previous = updated;
      actor = 'reader';
      await expect(orders.update({ id, input: { amount: 8 } })).rejects.toMatchObject({
        status: 403,
      });
      expect(await orders.read({ id })).toEqual({ data: updated });
      const absent = '00000000-0000-0000-0000-000000000000';
      await expect(orders.read({ id: absent })).rejects.toMatchObject({ status: 404 });
      const list =
        'GET /api/orders?filter.note=%E0%A4%9A%E0%A4%BE%E0%A4%AF+%26+coffee+%2B+50%25+%2F%3F%23%3D' +
        host +
        '&sort=-amount&limit=1&offset=';
      const path = '/api/orders/' + id;
      expect(calls).toEqual([
        'POST /api/orders 201',
        'POST /api/orders 201',
        list + '0 200',
        list + '1 200',
        'POST ' + path + '/preview 200',
        'GET ' + path + ' 200',
        'PATCH ' + path + ' 200',
        'PATCH ' + path + ' 403',
        'GET ' + path + ' 200',
        'GET /api/orders/' + absent + ' 404',
      ]);
    });
  }
}, 20000);
