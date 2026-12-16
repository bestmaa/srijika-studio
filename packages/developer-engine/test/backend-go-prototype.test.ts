import { once } from 'node:events';
import { copyFile, cp, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { expect, it, onTestFinished } from 'vitest';
import errors from '../../../examples/go-prototype/fixtures/errors.json';
import examples from '../../../examples/go-prototype/fixtures/success.json';
import { loadRuntimeBindings, startBackendAdapter } from '../src/backend/adapter.js';
import { initializeBackend } from '../src/backend/database.js';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { createHonoHost } from '../src/backend/http.js';
import { inspectBackendIR, serializeBackendIR } from '../src/backend/ir.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { rustGenerator } from '../src/backend/rust-generator.js';
import { withGoPrototype } from './go-prototype.js';
import { build, standalone } from './rust-service.js';

const source = fileURLToPath(new URL('../../../examples/rust-orders/', import.meta.url));
const url = 'https://orders.example';
const absent = '11111111-1111-4111-8111-111111111111';
const authorization = 'Bearer demo';

async function model(root: string, target: 'typescript' | 'rust') {
  const { ir, diagnostics } = await inspectBackendIR(root, target);
  expect(diagnostics).toEqual([]);
  if (!ir) throw new Error('Expected the Orders model.');
  return serializeBackendIR(ir);
}

const action = 'src/features/orders/operations/cancel/cancel.action.ts';
const handler = `import type { ActionContext } from '@srijika/cli/backend';
export async function cancel({ db, row, input }: ActionContext) {
  const { rows } = await db.query(
    'UPDATE srijika_data.orders SET note=$1, internal_note=$2 WHERE id=$3 RETURNING *',
    [input['reason'], 'Cancelled by staff', row['id']],
  );
  return rows[0]!;
}`;
const server = `import type { Call } from '@srijika/cli/backend';
import { cancel } from './${action}';
export default {
  authenticate: (request: Request) =>
    request.headers.get('authorization') === 'Bearer demo' ? 'staff' : null,
  policies: { staff: (call: Call) => call.actor === 'staff' ? {} : false },
  actions: { 'orders.cancel': cancel },
};`;

async function withReference(root: string, ir: string, run: (origin: string) => Promise<void>) {
  await cp(join(source, 'src'), join(root, 'src'), { recursive: true });
  await Promise.all([
    initializeBackend(root, 'pglite'),
    writeFile(join(root, 'package.json'), '{"type":"module"}'),
    writeFile(join(root, action), handler),
    writeFile(join(root, 'srijika.server.ts'), server),
  ]);
  expect(await model(root, 'typescript')).toBe(ir);
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const host = createHonoHost();
  const service = await startBackendAdapter(root, await loadRuntimeBindings(root), host.adapter);
  try {
    const listener = serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: host.app.fetch,
      overrideGlobalObjects: false,
    });
    try {
      if (!listener.listening) await once(listener, 'listening');
      const address = listener.address();
      if (!address || typeof address === 'string') throw new Error('Expected a local Hono port.');
      await run('http://127.0.0.1:' + address.port);
    } finally {
      await new Promise<void>((resolve) => listener.close(() => resolve()));
    }
  } finally {
    await service.close();
  }
}

function loopback(origin: string): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    const { pathname, search } = new URL(request.url);
    return fetch(new Request(origin + pathname + search, request), {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
  };
}

type Input = (typeof examples)[number]['input'];
interface ResponseData {
  data: { id: string };
}
interface Client {
  createClient(options: { baseUrl: string; headers: () => HeadersInit; fetch: typeof fetch }): {
    orders: {
      read(args: { id: string }): Promise<ResponseData>;
      create(args: { input: Input }): Promise<ResponseData>;
    };
  };
}

async function checks(root: string) {
  const { directory } = await exportBackend(root, undefined, { target: 'rust' });
  const sdk = (await import(pathToFileURL(join(root, directory, 'client.mjs')).href)) as Client;
  let send: typeof fetch;
  let allowed = false;
  let wire: { status: number; body: unknown };
  const { orders } = sdk.createClient({
    baseUrl: url,
    headers: () => (allowed ? { authorization } : {}),
    fetch: async (input, init) => {
      const response = await send(input, init);
      wire = { status: response.status, body: await response.clone().json() };
      return response;
    },
  });
  async function failure(call: Promise<ResponseData>, expected: typeof errors.forbidden) {
    await expect(call).rejects.toMatchObject({
      status: expected.status,
      message: expected.body.error,
    });
    expect(wire).toEqual(expected);
  }
  return async (host: 'Hono' | 'Rust' | 'Go', transport: typeof fetch) => {
    send = transport;
    allowed = false;
    await failure(orders.create({ input: examples[0]!.input }), errors.forbidden);
    allowed = true;
    await failure(orders.read({ id: absent }), errors.missing);
    const ids = new Set<string>();
    for (const { input, body } of examples) {
      const created = await orders.create({ input });
      const { id } = created.data;
      expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u);
      ids.add(id);
      expect({ data: { ...created.data, id: '$id' } }, host).toEqual(body);
      expect(wire).toEqual({ status: 201, body: created });
      expect(await orders.read({ id })).toEqual(created);
      expect(wire).toEqual({ status: 200, body: created });
      allowed = false;
      await failure(orders.read({ id }), errors.forbidden);
      allowed = true;
    }
    expect(ids.size).toBe(examples.length);
    // Send invalid JSON values directly so the client's own checks cannot mask a host error.
    for (const { input, honoError } of errors.invalidWrites) {
      const response = await send(url + '/api/orders', {
        method: 'POST',
        headers: { authorization, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      expect(response.status, host).toBe(errors.invalid.status);
      expect(await response.json(), host).toEqual(
        host === 'Hono' ? { error: honoError } : errors.invalid.body,
      );
    }
  };
}

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1')(
  'runs one Orders client and shared JSON fixtures against Hono, standalone Rust and native Go',
  async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'orders-prototype-')));
    onTestFinished(() => rm(work, { recursive: true, force: true }));
    const root = join(work, 'orders');
    await cp(join(source, 'src'), join(root, 'src'), { recursive: true });
    const bindings = 'srijika.bindings.json';
    await copyFile(join(source, bindings), join(root, bindings));
    const ir = await model(root, 'rust');
    const file = join(work, 'orders.ir.json');
    await writeFile(file, ir, { mode: 0o600 });
    const check = await checks(root);

    await withReference(join(work, 'reference'), ir, (origin) => check('Hono', loopback(origin)));
    const plan = await planBackendGeneration(root, rustGenerator, 'rust');
    await applyBackendGeneration(root, plan.planId, rustGenerator, 'rust');
    const target = join(work, 'target');
    expect(await build(join(root, plan.directory), target)).toEqual({ status: 0, errors: [] });
    await standalone(target, join(work, 'rust-host'), ({ fetch }) => check('Rust', fetch));
    await withGoPrototype(work, file, (origin) => check('Go', loopback(origin)));
  },
  420000,
);
