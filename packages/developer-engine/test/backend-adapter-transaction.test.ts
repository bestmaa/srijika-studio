import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, expectTypeOf, it, vi } from 'vitest';
import { initializeBackend, openBackendDatabase } from '../src/backend/database.js';
import * as gateways from '../src/backend/gateways.js';
import type { BackendModel } from '../src/backend/model.js';
import { OperationError } from '../src/backend/operation-types.js';
import type { ActionDatabase } from '../src/backend/runtime-bindings.js';
import { createBackendService } from '../src/backend/service.js';

const roots: string[] = [];
const empty: BackendModel = { version: 1, resources: [], locations: {}, dependencies: [] };
const bindings = { authenticate: () => null, policies: {} };

async function project(driver: 'sqlite' | 'pglite' = 'sqlite') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-transactions-')));
  roots.push(root);
  await initializeBackend(root, driver);
  return root;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it.each(['sqlite', 'pglite'] as const)(
  'isolates typed %s queries, rolls back failures and expires saved query functions',
  async (driver) => {
    const service = await createBackendService(await project(driver), empty, bindings);
    const insert = 'INSERT INTO notes (note) VALUES ($1) RETURNING note';
    const notes = () =>
      service.transaction(
        async (db) => (await db.query<{ note: string }>('SELECT note FROM notes')).rows,
      );
    try {
      const saved = await service.transaction(async (db) => {
        expect(Object.keys(db).sort()).toEqual(
          driver === 'sqlite' ? ['dialect', 'query'] : ['query'],
        );
        expect(db.dialect).toBe(driver === 'sqlite' ? driver : undefined);
        await db.query('CREATE TABLE notes (note TEXT UNIQUE)');
        const result = await db.query<{ note: string }>(insert, ['first']);
        expect(Object.keys(result)).toEqual(['rows']);
        return { query: db.query.bind(db), note: result.rows[0]!.note };
      });
      expectTypeOf(saved.note).toEqualTypeOf<string>();
      expect(saved.note).toBe('first');
      await expect(saved.query(insert, ['late'])).rejects.toThrow('transaction has ended');

      let expired!: ActionDatabase['query'];
      const failure = new Error('Task stopped.');
      await expect(
        service.transaction(async (db) => {
          expired = db.query.bind(db);
          await db.query(insert, ['second']);
          throw failure;
        }),
      ).rejects.toBe(failure);
      await expect(expired(insert, ['late'])).rejects.toThrow('transaction has ended');
      await expect(
        service.transaction(async (db) => {
          await db.query(insert, ['temporary']);
          await db.query(insert, ['first']);
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await notes()).toEqual([{ note: 'first' }]);
    } finally {
      await service.close();
    }
  },
  30000,
);

it('checks cancellation before admission, after queueing and before committing any changes', async () => {
  const service = await createBackendService(await project(), empty, bindings);
  const cancelled = { name: 'AbortError', message: 'Operation cancelled.' };
  const reason = new OperationError(400, 'Caller-provided detail.');
  const skipped = vi.fn(() => Promise.resolve());
  try {
    await expect(service.transaction(skipped, AbortSignal.abort(reason))).rejects.toMatchObject(
      cancelled,
    );
    const queued = new AbortController();
    const pending = service.transaction(skipped, queued.signal);
    queued.abort(reason);
    await expect(pending).rejects.toMatchObject(cancelled);
    expect(skipped).not.toHaveBeenCalled();

    await service.transaction((db) => db.query('CREATE TABLE notes (note TEXT)'));
    const controller = new AbortController();
    await expect(
      service.transaction(async (db) => {
        await db.query('INSERT INTO notes VALUES ($1)', ['cancelled']);
        controller.abort(reason);
      }, controller.signal),
    ).rejects.toMatchObject(cancelled);
    const during = new AbortController();
    let queryError: unknown;
    await expect(
      service.transaction(async (db) => {
        during.abort(reason);
        queryError = await db.query('SELECT 1').catch((error: unknown) => error);
        during.signal.throwIfAborted();
      }, during.signal),
    ).rejects.toMatchObject(cancelled);
    expect(queryError).toMatchObject(cancelled);
    expect(await service.transaction((db) => db.query('SELECT * FROM notes'))).toEqual({
      rows: [],
    });
  } finally {
    await service.close();
  }
});

it('shares rollback with custom actions and keeps a gateway timeout distinct from caller cancellation', async () => {
  const model: BackendModel = {
    ...empty,
    resources: [
      {
        id: 'orders',
        file: 'src/features/orders/orders.resource.ts',
        fields: { id: { type: 'uuid', primary: true }, note: { type: 'text', writable: true } },
        operations: {
          read: { method: 'GET', path: '/api/orders/:id', policy: 'staff' },
          cancel: { method: 'POST', path: '/api/orders/:id/cancel', policy: 'staff' },
        },
      },
    ],
  };
  const id = '00000000-0000-0000-0000-000000000001';
  const call = { resource: 'orders', id, actor: 'staff' };
  const timeout = new OperationError(504, 'Gateway call stopped.');
  const controller = new AbortController();
  const remote = new AbortController();
  vi.spyOn(gateways, 'createGateways').mockResolvedValueOnce({
    call: () => {
      remote.abort();
      return Promise.reject(timeout);
    },
    close: () => Promise.resolve(),
  });
  const service = await createBackendService(await project(), model, {
    authenticate: () => null,
    policies: { staff: ({ actor }) => (actor === 'staff' ? {} : false) },
    actions: {
      'orders.cancel': async ({ db, input, gateway, row }) => {
        await db.query('UPDATE srijika_data_orders SET note = $1 WHERE id = $2', ['cancelled', id]);
        if (input['remote']) await gateway('notify', {});
        else controller.abort();
        return row;
      },
    },
  });
  try {
    await service.transaction(async (db) => {
      await db.query('CREATE TABLE srijika_data_orders (id TEXT PRIMARY KEY, note TEXT)');
      await db.query('INSERT INTO srijika_data_orders VALUES ($1,$2)', [id, 'ready']);
    });
    await expect(
      service.execute({ ...call, operation: 'read', actor: null }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.execute({ ...call, operation: 'cancel', signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      service.execute({
        ...call,
        operation: 'cancel',
        input: { remote: true },
        signal: remote.signal,
      }),
    ).rejects.toBe(timeout);
    expect(await service.execute({ ...call, operation: 'read' })).toEqual({
      data: { id, note: 'ready' },
    });
  } finally {
    await service.close();
  }
});

it('closes gateways on database startup failure and releases the database if gateway teardown fails', async () => {
  const root = await project();
  const close = vi.fn(() => Promise.resolve());
  const failure = new Error('Gateway shutdown failed.');
  const shutdown = vi.fn(() => Promise.reject(failure));
  vi.spyOn(gateways, 'createGateways')
    .mockResolvedValueOnce({ call: vi.fn(), close })
    .mockResolvedValueOnce({ call: vi.fn(), close: shutdown });
  const owner = await openBackendDatabase(root, 'runtime');
  try {
    await expect(createBackendService(root, empty, bindings)).rejects.toThrow('in use');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await owner.close();
  }
  const service = await createBackendService(root, empty, bindings);
  await expect(service.close()).rejects.toBe(failure);
  await expect(service.close()).rejects.toBe(failure);
  expect(shutdown).toHaveBeenCalledOnce();
  await expect(service.transaction((db) => db.query('SELECT 1'))).rejects.toMatchObject({
    status: 503,
  });
  const reopened = await openBackendDatabase(root, 'runtime');
  await reopened.close();
});
