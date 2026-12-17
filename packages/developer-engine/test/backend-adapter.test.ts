import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import {
  startBackendAdapter,
  adapterVersion,
  type BackendAdapter,
  type AdapterContext,
  type RuntimeBindings,
} from '../src/backend/adapter.js';
import { initializeBackend } from '../src/backend/database.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'adapter-')));
  roots.push(root);
  await initializeBackend(root, 'sqlite');
  const owner = join(root, 'src/features/orders');
  await mkdir(owner, { recursive: true });
  await writeFile(
    join(owner, 'orders.resource.ts'),
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true},note:{type:'text',writable:true}},operations:{list:{policy:'staff'},create:{policy:'staff'},delete:{policy:'staff'},read:{policy:'staff'}}};",
  );
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  return root;
}

const bindings: RuntimeBindings = {
  authenticate: (req) => req.headers.get('authorization'),
  policies: { staff: ({ actor }) => (actor === 'staff' ? {} : false) },
};
function host() {
  let ctx: AdapterContext;
  const start = vi.fn((context: AdapterContext) => {
    ctx = context;
    return Promise.resolve();
  });
  const close = vi.fn(() => Promise.resolve());
  const adapter: BackendAdapter = { version: adapterVersion, capabilities: [], start, close };
  return { adapter, start, close, context: () => ctx };
}

it('rejects incompatible versions and capabilities before opening a project', async () => {
  const { adapter, start, close } = host();
  const invalid = (v: unknown) => startBackendAdapter('absent', bindings, v as BackendAdapter);
  await expect(invalid({ ...adapter, version: 2 })).rejects.toThrow(/version/);
  await expect(invalid({ ...adapter, capabilities: ['unknown'] })).rejects.toThrow(/capability/);
  await expect(invalid({ ...adapter, close: null })).rejects.toThrow(/close/);
  await expect(
    startBackendAdapter('absent', bindings, adapter, { required: ['storage'] }),
  ).rejects.toThrow(/storage/);
  const controller = new AbortController();
  controller.abort('not public');
  await expect(
    startBackendAdapter('absent', bindings, adapter, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(start).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('derives requirements from policies, sessions and gateway declarations before starting', async () => {
  const { adapter, start } = host();
  const root = await project();
  await expect(startBackendAdapter(root, { ...bindings, policies: {} }, adapter)).rejects.toThrow(
    /Missing named policy/,
  );
  await expect(
    startBackendAdapter(root, { ...bindings, sessionActor: () => Promise.resolve(null) }, adapter),
  ).rejects.toThrow(/sessions/);
  await mkdir(join(root, 'src/features/orders/operations/ship'), { recursive: true });
  await writeFile(join(root, 'src/features/orders/operations/ship/ship.action.ts'), 'export {};');
  await writeFile(
    join(root, 'src/features/orders/orders.resource.ts'),
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{ship:{policy:'staff'}}};",
  );
  await writeFile(
    join(root, 'srijika.gateways.json'),
    JSON.stringify({
      version: 1,
      gateways: {
        delivery: {
          mode: 'http',
          input: { grams: 'integer' },
          output: { cost: 'integer' },
          operations: ['orders.ship'],
          concurrency: 1,
          timeoutMs: 200,
        },
      },
    }),
  );
  await expect(startBackendAdapter(root, bindings, adapter)).rejects.toThrow(
    /capability: gateways/,
  );
  expect(start).not.toHaveBeenCalled();
});

it('shuts down partial starts and releases the database before returning failure', async () => {
  const root = await project();
  const { adapter, start, close } = host();
  start.mockImplementationOnce(async (context) => {
    await context.transaction(async (db) => {
      await db.query('SELECT 1');
    });
    throw new Error('Mount failed');
  });
  await expect(startBackendAdapter(root, bindings, adapter)).rejects.toThrow('Mount failed');
  expect(close).toHaveBeenCalledOnce();
  const handle = await startBackendAdapter(root, bindings, adapter);
  await Promise.all([handle.close(), handle.close()]);
  expect(close).toHaveBeenCalledTimes(2);
});

it('cancels a pending startup, shuts down exactly once and rejects retained work', async () => {
  const root = await project();
  const controller = new AbortController();
  const { adapter, start, close } = host();
  let retained!: AdapterContext;
  start.mockImplementationOnce(async (context) => {
    retained = context;
    controller.abort(new Error('private'));
    await new Promise<void>(() => undefined);
  });
  await expect(
    startBackendAdapter(root, bindings, adapter, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(close).toHaveBeenCalledOnce();
  expect(retained.signal.aborted).toBe(true);
  await expect(retained.transaction(() => Promise.resolve(true))).rejects.toMatchObject({
    name: 'AbortError',
  });
});

it('uses the binding identity and maps declared routes, JSON limits and projected responses', async () => {
  const { adapter, context } = host();
  const login: RuntimeBindings = {
    ...bindings,
    authenticate(request) {
      if (request.headers.get('authorization') === 'broken') throw new Error('private');
      return bindings.authenticate(request);
    },
  };
  const handle = await startBackendAdapter(await project(), login, adapter);
  const req = (
    method: string,
    body?: string,
    id = '',
    authorization = 'staff',
    type = 'application/json',
  ) =>
    context().dispatch(
      new Request('https://shop.example/api/orders' + id, {
        method,
        headers: { authorization, 'content-type': type },
        ...(body !== undefined && { body }),
      }),
    );
  try {
    expect(context().routes).toContainEqual({
      resource: 'orders',
      operation: 'create',
      method: 'POST',
      path: '/api/orders',
      success: 201,
    });
    expect((await req('GET', undefined, '', '')).status).toBe(403);
    const failure = await req('GET', undefined, '', 'broken');
    expect(failure.status).toBe(500);
    expect(await failure.json()).toEqual({ error: 'Operation failed.' });
    expect((await req('PUT', '{}')).status).toBe(404);
    expect((await req('POST', '{')).status).toBe(400);
    expect((await req('POST', '{}', '', 'staff', 'text/plain')).status).toBe(415);
    expect((await req('POST', 'x'.repeat(1024 * 1024 + 1))).status).toBe(413);
    const created = await req('POST', '{"note":"ok"}');
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string; note: string } };
    expect(data.note).toBe('ok');
    expect((await req('GET', undefined, '/' + data.id)).status).toBe(200);
    const removed = await req('DELETE', undefined, '/' + data.id);
    expect(removed.status).toBe(204);
    expect(await removed.text()).toBe('');
    expect((await req('GET', undefined, '/' + data.id)).status).toBe(404);
  } finally {
    await handle.close();
  }
});

it('applies session protections and cancels dispatch and shutdown without leaking abort reasons', async () => {
  vi.stubEnv('SRIJIKA_ORIGIN', 'https://shop.example');
  const { adapter, context, close } = host();
  const controller = new AbortController();
  const handle = await startBackendAdapter(
    await project(),
    { ...bindings, sessionActor: () => Promise.resolve('staff') },
    { ...adapter, capabilities: ['sessions', 'cache', 'queues', 'storage'] },
    { required: ['cache', 'queues', 'storage'], signal: controller.signal },
  );
  const dispatch = (request: Request) => context().dispatch(request);
  const url = 'https://shop.example/api/orders';
  try {
    const result = await dispatch(new Request(url));
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(
      (
        await dispatch(
          new Request(url, {
            method: 'POST',
            headers: { cookie: 'session=example', origin: 'https://elsewhere.example' },
          }),
        )
      ).status,
    ).toBe(403);
    const abort = new AbortController();
    abort.abort('private');
    await expect(dispatch(new Request(url, { signal: abort.signal }))).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    await expect(dispatch(new Request(url))).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    await handle.close();
  }
  expect(close).toHaveBeenCalledOnce();
});

it.each(['disconnect', 'shutdown'])(
  'cancels pending authentication on %s after garbage collection',
  async (reason) => {
    const { adapter, context } = host();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const handle = await startBackendAdapter(
      await project(),
      {
        ...bindings,
        authenticate(request) {
          return new Promise<null>((resolve) => {
            request.signal.addEventListener('abort', () => resolve(null), { once: true });
            entered();
          });
        },
      },
      adapter,
    );
    const controller = new AbortController();
    const pending = context().dispatch(
      new Request('https://shop.example/api/orders', { signal: controller.signal }),
    );
    const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    const session = new Session();
    try {
      await started;
      // WeakRef targets stay alive through the turn in which they were created.
      await setImmediate();
      session.connect();
      await session.post('HeapProfiler.collectGarbage');
      if (reason === 'disconnect') controller.abort();
      else await handle.close();
      await cancelled;
    } finally {
      session.disconnect();
      await handle.close();
    }
  },
);
