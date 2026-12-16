import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AdapterContext, RuntimeBindings } from './adapter.js';
import type { AdapterSubject } from './adapter-test.js';
import { initializeBackend } from './database.js';
import { planBackendMigration, runBackendMigrations } from './migrations.js';

const orders = `export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    note: { type: 'text', required: true, writable: true },
    internal_note: { type: 'text', private: true },
  },
  operations: { list: { policy: 'staff' }, create: { policy: 'staff' }, read: { policy: 'staff' } },
} as const;
`;

export async function prepareFixture(root: string) {
  await initializeBackend(root, 'sqlite');
  const folder = join(root, 'src/features/orders');
  await mkdir(folder);
  await writeFile(join(folder, 'orders.resource.ts'), orders, { flag: 'wx' });
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
}

function verify(condition: unknown): asserts condition {
  if (!condition) throw new Error('Contract mismatch.');
}

export function fixture(subject: AdapterSubject) {
  const authorization = 'Bearer ' + randomUUID();
  const cookie = 'session=' + randomUUID();
  const internal = randomUUID();
  const note = randomUUID();
  const slow = 'Bearer ' + randomUUID();
  const url = 'https://orders.example/api/orders';
  const identity = {};
  let authenticated = false;
  let denied = false;
  let sessionValid = true;
  let release!: () => void;
  let interrupted!: () => void;
  const serverCancelled = new Promise<void>((resolve) => {
    interrupted = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bindings: RuntimeBindings = {
    authenticate(request) {
      const credential = request.headers.get('authorization');
      if (credential === slow) {
        release();
        return new Promise<null>((resolve) => {
          const abort = () => {
            interrupted();
            resolve(null);
          };
          if (request.signal.aborted) abort();
          else request.signal.addEventListener('abort', abort, { once: true });
        });
      }
      if (credential !== authorization) return null;
      authenticated = true;
      return identity;
    },
    policies: {
      staff({ actor, operation }) {
        if (actor === identity) return { where: { internal_note: internal } };
        if (operation === 'create') denied = true;
        return false;
      },
    },
  };
  if (subject.adapter.capabilities.includes('sessions')) {
    bindings.sessionActor = (request) =>
      Promise.resolve(sessionValid && request.headers.get('cookie') === cookie ? identity : null);
  }
  function post(signal: AbortSignal, allowed: boolean) {
    return subject.request(
      new Request(url, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', ...(allowed && { authorization }) },
        body: JSON.stringify({ note }),
      }),
    );
  }
  let created: Response;
  return {
    bindings,
    async routing(signal: AbortSignal) {
      const missing = await subject.request(
        new Request(url + '/absent/missing', { headers: { authorization }, signal }),
      );
      verify(missing.status === 404);
      const list = await subject.request(
        new Request(url + '?limit=3', { headers: { authorization }, signal }),
      );
      verify(list.status === 200);
      const result = (await list.json()) as { page?: { limit?: number } };
      verify(result.page?.limit === 3);
    },
    async authentication(signal: AbortSignal) {
      authenticated = false;
      created = await post(signal, true);
      verify(authenticated && created.status === 201);
    },
    async projection(signal: AbortSignal) {
      const data = (await created.json()) as { data: { id: string; note: string } };
      verify(typeof data.data.id === 'string' && data.data.note === note);
      verify(
        Object.keys(data.data).sort().join(',') === 'id,note' && Object.keys(data).length === 1,
      );
      const response = await subject.request(
        new Request(url + '/' + data.data.id, { signal, headers: { authorization } }),
      );
      verify(response.status === 200);
      const row = (await response.json()) as typeof data;
      verify(row.data.id === data.data.id && row.data.note === note);
      verify(Object.keys(row.data).sort().join(',') === 'id,note' && Object.keys(row).length === 1);
    },
    async deny(context: AdapterContext, signal: AbortSignal) {
      const response = await post(signal, false);
      verify(response.status === 403 && denied);
      const body = (await response.json()) as { error: unknown };
      verify(typeof body.error === 'string' && Object.keys(body).length === 1);
      const { rows } = await context.transaction(
        (db) => db.query('SELECT internal_note FROM srijika_data_orders'),
        signal,
      );
      verify(rows.length === 1 && rows[0]?.['internal_note'] === internal);
    },
    async sessions(signal: AbortSignal) {
      const get = () => subject.request(new Request(url, { signal, headers: { cookie } }));
      verify((await get()).status === 200);
      sessionValid = false;
      verify((await get()).status === 403);
    },
    async timeout(signal: AbortSignal) {
      const abort = new AbortController();
      const response = subject
        .request(
          new Request(url, {
            signal: AbortSignal.any([abort.signal, signal]),
            headers: { authorization: slow },
          }),
        )
        .then(
          (r) => r.status === 504,
          (e: unknown) => e instanceof Error && e.name === 'AbortError',
        );
      await Promise.race([waiting, response]);
      abort.abort();
      verify(await response);
      await serverCancelled;
    },
    async stopped(signal: AbortSignal) {
      let response: Response;
      try {
        response = await subject.request(new Request(url, { headers: { authorization }, signal }));
      } catch {
        return;
      }
      verify(response.status === 503);
    },
  };
}

export async function checkRollback(context: AdapterContext, signal: AbortSignal) {
  const marker = randomUUID();
  const rejected = new Error('Rollback probe');
  let rolledBack = false;
  try {
    await context.transaction(async (db) => {
      await db.query('INSERT INTO srijika_data_orders (note) VALUES ($1)', [marker]);
      throw rejected;
    }, signal);
  } catch (error) {
    rolledBack = error === rejected;
  }
  const { rows } = await context.transaction(
    (db) => db.query('SELECT id FROM srijika_data_orders WHERE note=$1', [marker]),
    signal,
  );
  verify(rolledBack && rows.length === 0);
}
