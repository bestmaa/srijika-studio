import { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend, openBackendDatabase } from '../src/backend/database.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';

const prefix = 'src/features/orders';
const definition = (field: string, extra = '') =>
  "export default {id:'orders',fields:{id:{type:'uuid',primary:true}," +
  field +
  ":{type:'text',writable:true,unique:true},ready:{type:'boolean',writable:true,filter:true}," +
  "placed:{type:'timestamp',writable:true,unique:true,filter:true}" +
  extra +
  "},operations:{list:{policy:'staff'},read:{policy:'staff'},create:{policy:'staff'}," +
  "update:{policy:'staff'},delete:{policy:'staff'}}};";

it('serves a file-backed SQLite resource, preserves rows through a rename, and checks history', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-sqlite-')));
  try {
    await initializeBackend(root, 'sqlite');
    await mkdir(join(root, prefix));
    const resource = join(root, prefix, 'orders.resource.ts');
    await writeFile(resource, definition('note'));
    await planBackendMigration(root);
    expect(await runBackendMigrations(root, 'inspect')).toEqual({
      applied: [],
      pending: ['000001'],
    });
    await runBackendMigrations(root, 'apply');
    const model = (await inspectBackend(root)).model!;
    const api = await createBackendHttpApp(root, model, {
      authenticate: (request) => request.headers.has('authorization'),
      policies: { staff: (call) => (call.actor ? {} : false) },
    });
    let orderId: string;
    try {
      const send = (method: string, path: string, input?: object, authenticated = true) =>
        api.app.request(path, {
          method,
          ...(input && { body: JSON.stringify(input) }),
          headers: {
            'content-type': 'application/json',
            ...(authenticated && { authorization: 'test' }),
          },
        });
      expect((await send('POST', '/api/orders', { note: 'denied' }, false)).status).toBe(403);
      expect((await send('POST', '/api/orders', { note: 'A\0B' })).status).toBe(400);
      const created = await send('POST', '/api/orders', {
        note: 'Window table',
        ready: true,
        placed: '2026-12-11T15:00:00+05:30',
      });
      expect(created.status).toBe(201);
      const { data } = (await created.json()) as {
        data: { id: string; ready: boolean; note: string; placed: string };
      };
      orderId = data.id;
      expect(orderId).toMatch(/^[a-f0-9-]{36}$/);
      expect(data).toEqual({
        id: orderId,
        note: 'Window table',
        ready: true,
        placed: '2026-12-11T09:30:00.000Z',
      });
      expect((await send('POST', '/api/orders', { note: 'Window table' })).status).toBe(409);
      expect((await send('PATCH', '/api/orders/' + orderId, { ready: false })).status).toBe(200);
      const list = await send('GET', '/api/orders?filter.ready=false&limit=1');
      expect(((await list.json()) as { data: unknown }).data).toEqual([{ ...data, ready: false }]);
      for (const suffix of ['001', '002']) {
        const placed = '2030-01-02T03:04:05.123' + suffix + 'Z';
        const note = 'Table ' + suffix;
        expect((await send('POST', '/api/orders', { note, placed })).status).toBe(201);
        const result = await send(
          'GET',
          '/api/orders?' + new URLSearchParams({ 'filter.placed': placed }).toString(),
        );
        const match = (await result.json()) as { data: { note: string; id: string }[] };
        expect(match.data.map((value) => value.note)).toEqual([note]);
        expect((await send('DELETE', '/api/orders/' + match.data[0]!.id)).status).toBe(204);
      }
      const disposable = await send('POST', '/api/orders', { note: 'Test check' });
      const disposableId = ((await disposable.json()) as { data: { id: string } }).data.id;
      expect((await send('DELETE', '/api/orders/' + disposableId)).status).toBe(204);
      await expect(openBackendDatabase(root, 'runtime')).rejects.toThrow('in use');
    } finally {
      await api.close();
    }
    await writeFile(resource, definition('message'));
    await planBackendMigration(root, { rename: 'orders.note=message' });
    const custom = await openBackendDatabase(root, 'runtime');
    try {
      await custom.query('CREATE INDEX custom_ready ON srijika_data_orders(ready)');
    } finally {
      await custom.close();
    }
    await expect(runBackendMigrations(root, 'apply')).rejects.toThrow(
      'has custom columns, indexes or triggers',
    );
    const checked = await openBackendDatabase(root, 'runtime');
    try {
      expect((await checked.query('SELECT note FROM srijika_data_orders')).rows[0]?.['note']).toBe(
        'Window table',
      );
      await checked.query('DROP INDEX custom_ready');
    } finally {
      await checked.close();
    }

    await runBackendMigrations(root, 'apply');
    const reopened = await openBackendDatabase(root, 'runtime');
    try {
      expect((await reopened.query('SELECT id, message FROM srijika_data_orders')).rows).toEqual([
        { id: orderId, message: 'Window table' },
      ]);
    } finally {
      await reopened.close();
    }
    await writeFile(resource, definition('message', ",qty:{type:'integer',required:true}"));
    expect((await planBackendMigration(root)).warnings.join(' ')).toContain('Backfill');
    await expect(runBackendMigrations(root, 'apply')).rejects.toThrow('SQLite migration failed');
    expect((await runBackendMigrations(root, 'inspect')).pending).toEqual(['000003']);
    await appendFile(join(root, 'migrations/srijika/000002/sqlite.sql'), '-- modified\n');
    await expect(runBackendMigrations(root, 'inspect')).rejects.toThrow('history conflict');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
