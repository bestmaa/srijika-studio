import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend } from '../src/backend/database.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';

it('ships an independently importable client and detects changes to its contract', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-export-')));
  try {
    await initializeBackend(root, 'pglite');
    const path = join(root, 'src/features/orders');
    await mkdir(path, { recursive: true });
    const source =
      "export default {id:'orders',fields:{id:{type:'uuid',primary:true},note:{type:'text',writable:true},secret:{type:'text',private:true}},operations:{list:{policy:'staff'},create:{policy:'staff'}}};";
    await writeFile(join(path, 'orders.resource.ts'), source);
    const first = await exportBackend(root);
    expect(await exportBackend(root)).toEqual(first);
    const spec = await readFile(join(root, first.directory, 'openapi.json'), 'utf8');
    expect(spec).not.toContain('secret');
    expect(spec).not.toContain('"delete"');
    await planBackendMigration(root);
    await runBackendMigrations(root, 'apply');
    const model = (await inspectBackend(root)).model!;
    const api = await createBackendHttpApp(root, model, {
      authenticate: (r) => r.headers.get('authorization'),
      policies: { staff: ({ actor }) => (actor === 'example' ? {} : false) },
    });
    try {
      const module = (await import(
        pathToFileURL(join(root, first.directory, 'client.mjs')).href
      )) as {
        createClient: (options: unknown) => {
          orders: { create: (options: unknown) => Promise<{ data: { note: string } }> };
        };
      };
      const client = module.createClient({
        baseUrl: 'http://localhost',
        headers: { authorization: 'example' },
        fetch: (url: URL, init: RequestInit) => api.app.request(url.toString(), init),
      });
      expect((await client.orders.create({ input: { note: 'External order' } })).data.note).toBe(
        'External order',
      );
    } finally {
      await api.close();
    }
    await writeFile(
      join(path, 'orders.resource.ts'),
      source.replace("note:{type:'text',writable:true},", ''),
    );
    const changed = await exportBackend(root, first.directory + '/contract.json');
    expect(changed.breakingChanges).toContainEqual({
      resource: 'orders',
      operations: ['list', 'create'],
      reason: 'Field contract changed: note',
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
