import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import { planBackendMigration, runBackendMigrations } from '@srijika/developer-engine';
import { tokens, withOrders } from '../../developer-engine/test/rust-operations.js';
import { withPostgres } from '../../developer-engine/test/rust-postgres.js';

const modes = ['managed', 'hybrid'] as const;
export const choices = [
  { mode: 'architecture-only', adapter: 'none', admin: false },
  ...modes.flatMap((mode) => [
    { mode, adapter: 'starter', admin: true },
    { mode, adapter: 'starter', admin: false },
    { mode, adapter: 'custom', admin: false },
    { mode, adapter: 'none', admin: false },
  ]),
];
export type Choice = (typeof choices)[number];

export async function serveNative(
  { work, api }: { work: string; api: string },
  choice: Choice,
  binary: string,
  pg: string,
  target: 'rust' | 'go',
) {
  const { mode, adapter, admin } = choice;
  await withPostgres(work, pg, async (cluster) => {
    await planBackendMigration(api, { target });
    await runBackendMigrations(api, 'apply', cluster.url);
    await cluster.admin.query(`
      GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime;
      GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA srijika_data TO orders_runtime;
    `);
    const config = {
      binary,
      cwd: work,
      url: cluster.runtime,
      tokens: tokens(),
      ...(admin && { managed: api }),
    };
    const { readerToken: reader, editorToken: editor } = config.tokens;
    const direct = adapter === 'none' || (target === 'rust' && adapter === 'custom');
    await withOrders(config, direct ? 'direct' : 'http', async (call) => {
      const status = await call('', 'GET', '/api/_modules/auth/status');
      if (admin) {
        expect(status).toMatchObject({ status: 200, body: { data: { setup: true } } });
        const setup = (await readFile(join(api, '.srijika/owner-setup.txt'), 'utf8')).trim();
        const body = { username: 'owner', password: randomUUID(), setup };
        const bootstrap = () => call('', 'POST', '/api/_modules/auth/bootstrap', body);
        expect((await bootstrap()).status).toBe(200);
        expect((await bootstrap()).status).toBe(409);
      } else expect(status.status).toBe(404);
      if (adapter === 'custom') expect((await call('', 'GET', '/shop')).status).toBe(204);
      expect((await call(reader, 'POST', '/api/orders', { note: 'Forbidden' })).status).toBe(403);
      const result = await call(editor, 'POST', '/api/orders', { note: 'First' });
      expect(result.status).toBe(201);
      const { id } = (result.body as { data: { id: string } }).data;
      const path = '/api/orders/' + id;
      expect((await call(reader, 'GET', path)).body).toEqual(result.body);
      const detail = await call(reader, 'GET', '/api/tickets/' + id);
      const action = await call(editor, 'POST', path + '/cancel', { grams: 100 });
      if (mode === 'hybrid') {
        expect(detail).toMatchObject({ status: 200, body: result.body });
        expect(action).toMatchObject({ status: 200, body: { data: { cancel_count: 1 } } });
      } else {
        expect([detail.status, action.status]).toEqual([404, 404]);
        expect((await call(editor, 'DELETE', path)).status).toBe(204);
      }
    });
  });
}
