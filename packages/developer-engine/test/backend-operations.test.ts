import { mkdtemp, mkdir, realpath, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { serve } from '@hono/node-server';
import { once } from 'node:events';
import { initializeBackend, openBackendDatabase } from '../src/backend/database.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import { OperationError } from '../src/backend/operation-types.js';

it('runs selected, scoped operations and a handwritten cancellation over HTTP and direct calls', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-http-')));
  try {
    await initializeBackend(root, 'pglite');
    const orders = join(root, 'src/features/orders');
    await mkdir(join(orders, 'operations/cancel'), { recursive: true });
    await writeFile(
      join(orders, 'operations/cancel/cancel.action.ts'),
      'export const actionName="cancel";',
    );
    await writeFile(
      join(orders, 'orders.resource.ts'),
      `export default {id:'orders',fields:{
    id:{type:'uuid',primary:true},note:{type:'text',writable:true,sort:true,filter:true},
    customer:{type:'text',required:true},status:{type:'text'},internal:{type:'text',private:true}},
    operations:{list:{policy:'own'},read:{policy:'own'},create:{policy:'own'},update:{policy:'own'},cancel:{policy:'own'}}};`,
    );
    await planBackendMigration(root);
    await runBackendMigrations(root, 'apply');
    const seed = await openBackendDatabase(root, 'runtime');
    await seed.query(
      "INSERT INTO srijika_data.orders(customer,note) VALUES ('someone-else','hidden')",
    );
    await seed.close();
    const model = (await inspectBackend(root)).model!;
    await expect(
      createBackendHttpApp(root, model, { authenticate: () => null, policies: {} }),
    ).rejects.toThrow('Missing named policy');
    const api = await createBackendHttpApp(root, model, {
      authenticate: (req) =>
        req.headers.get('authorization') === 'Bearer test-session' ? 'river' : null,
      admin: { allow: (actor) => actor === 'river', graphApps: () => [] },
      policies: {
        own: (call) =>
          call.actor === 'river'
            ? { where: { customer: 'river' }, readable: ['id', 'note', 'status'] }
            : false,
      },
      actions: {
        'orders.cancel': async ({ row, db, input }) => {
          if (input['reason'] !== 'requested') throw new OperationError(400, 'Choose a reason.');
          if (row['status'] === 'cancelled') throw new OperationError(409, 'Already cancelled.');
          return (
            await db.query(
              "UPDATE srijika_data.orders SET status='cancelled' WHERE id=$1 RETURNING *",
              [row['id']],
            )
          ).rows[0]!;
        },
      },
    });
    const server = serve({ fetch: api.app.fetch, hostname: '127.0.0.1', port: 0 });
    try {
      if (!server.listening) await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing server address');
      const base = 'http://127.0.0.1:' + address.port + '/api/orders';
      const headers = { authorization: 'Bearer test-session', 'content-type': 'application/json' };
      expect((await fetch(base)).status).toBe(403);
      const created = await fetch(base, {
        method: 'POST',
        headers,
        body: JSON.stringify({ note: 'hello' }),
      });
      expect(created.status).toBe(201);
      const { data } = (await created.json()) as { data: { id: string; note: string } };
      const path = base + '/' + data.id;
      const capabilityUrl = new URL('/api/_admin/capabilities', base);
      expect((await fetch(capabilityUrl)).status).toBe(403);
      capabilityUrl.searchParams.set('resource', 'orders');
      capabilityUrl.searchParams.set('id', data.id);
      const metadata = await fetch(capabilityUrl, { headers });
      expect(metadata.headers.get('cache-control')).toContain('no-store');
      const body = await metadata.text();
      expect(body).toContain('cancel');
      expect(body).not.toContain('internal');
      expect(body).not.toContain('customer');
      const operatorGraphUrl = new URL('/api/_admin/graph', base);
      expect((await fetch(operatorGraphUrl)).status).toBe(403);
      const operatorGraph = await (await fetch(operatorGraphUrl, { headers })).text();
      expect(operatorGraph).toContain('orders/field/status');
      for (const hidden of ['internal', 'customer', 'policy/', 'src/features', 'migrations/'])
        expect(operatorGraph).not.toContain(hidden);
      capabilityUrl.searchParams.set('id', '00000000-0000-0000-0000-000000000000');
      const absent = await (await fetch(capabilityUrl, { headers })).text();
      expect(absent).not.toContain('cancel');
      expect(((await (await fetch(path, { headers })).json()) as { data: unknown }).data).toEqual({
        id: data.id,
        note: 'hello',
        status: null,
      });
      expect(
        await (await fetch(base + '?limit=1&filter.note=hello&sort=-note', { headers })).json(),
      ).toEqual({
        data: [{ id: data.id, note: 'hello', status: null }],
        page: { limit: 1, offset: 0, hasMore: false },
      });
      expect((await fetch(base + '?filter.internal=secret', { headers })).status).toBe(400);
      expect(
        (await fetch(path, { method: 'PATCH', headers, body: '{"status":"cancelled"}' })).status,
      ).toBe(400);
      expect((await fetch(path, { method: 'DELETE', headers })).status).toBe(404);
      expect(
        (await fetch(path + '/cancel', { method: 'POST', headers, body: '{"reason":"requested"}' }))
          .status,
      ).toBe(200);
      await expect(
        api.execute({
          resource: 'orders',
          operation: 'cancel',
          id: data.id,
          input: { reason: 'requested' },
          actor: 'river',
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        (await api.execute({ resource: 'orders', operation: 'list', actor: 'river' })).data,
      ).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      await api.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
