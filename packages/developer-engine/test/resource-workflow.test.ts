import { mkdir, mkdtemp, realpath, readFile, rm, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { resourceWorkflow } from '../src/backend/workflow.js';

it('reviews one declaration, generates checked consumers and keeps server-only values private', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'resource-flow-')));
  try {
    await initializeBackend(root, 'sqlite');
    const path = join(root, 'src/features/orders');
    await mkdir(join(path, 'operations/cancel'), { recursive: true });
    const action = join(path, 'operations/cancel/cancel.action.ts');
    await writeFile(action, "export const actionName='cancel';");
    const file = join(path, 'orders.resource.ts');
    const source =
      "export default {id:'orders',fields:{id:{type:'uuid',primary:true},note:{type:'text',writable:true},internal:{type:'text',private:true}},operations:{list:{policy:'staff'},create:{policy:'staff'},cancel:{policy:'staff'}}};";
    await writeFile(file, source);
    const plan = await resourceWorkflow(root);
    expect(plan.current).toBe(false);
    expect(plan.migration.sql).toContain('orders');
    expect(plan.operations['orders']).not.toContain('delete');
    const out = join(root, plan.directory);
    await expect(access(out)).rejects.toThrow();
    await expect(access(join(root, 'migrations/srijika/000001/up.sql'))).rejects.toThrow();
    const installed = await resourceWorkflow(root, {}, plan.planId);
    expect(installed.current).toBe(true);
    expect(await resourceWorkflow(root, {}, installed.planId)).toEqual(installed);
    for (const { path } of plan.changes.filter((c) => c.path !== 'manifest.json'))
      expect(await readFile(join(out, path), 'utf8')).not.toContain('internal');
    const program = ts.createProgram(
      ['client.ts', 'admin.ts', 'contract.test.ts'].map((name) => join(out, name)),
      {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        types: ['node'],
        noEmit: true,
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        skipLibCheck: true,
        allowImportingTsExtensions: true,
      },
    );
    expect(ts.getPreEmitDiagnostics(program).map((d) => d.messageText)).toEqual([]);
    await promisify(execFile)(
      process.execPath,
      ['--experimental-strip-types', '--test', 'contract.test.ts'],
      { cwd: out },
    );
    const mod = (await import(pathToFileURL(join(out, 'client.ts')).href)) as {
      createClient(options: unknown): {
        orders: {
          create(req: unknown): Promise<{ data: { id: string; note: string } }>;
          cancel(req: unknown): Promise<unknown>;
        };
      };
    };
    await planBackendMigration(root);
    await runBackendMigrations(root, 'apply');
    const model = (await inspectBackend(root)).model!;
    const api = await createBackendHttpApp(root, model, {
      authenticate: (req) => req.headers.get('authorization'),
      policies: { staff: ({ actor }) => (actor === 'staff' ? {} : false) },
      actions: { 'orders.cancel': ({ row }) => Promise.resolve({ ...row, note: 'cancelled' }) },
    });
    try {
      const orders = (role: string) =>
        mod.createClient({
          baseUrl: 'http://localhost',
          headers: { authorization: role },
          fetch: (url: URL, init: RequestInit) => api.app.request(url.toString(), init),
        }).orders;
      await expect(orders('guest').create({ input: { note: 'A' } })).rejects.toMatchObject({
        status: 403,
      });
      await expect(orders('staff').create({ input: { internal: 'x' } })).rejects.toThrow(
        'Invalid API',
      );
      const { data } = await orders('staff').create({ input: { note: 'B' } });
      expect(data.note).toBe('B');
      expect(await orders('staff').cancel({ id: data.id, input: {} })).toMatchObject({
        data: { note: 'cancelled' },
      });
    } finally {
      await api.close();
    }
    const next = await resourceWorkflow(root, { headless: true });
    expect(next.changes).toContainEqual({ kind: 'remove', path: 'admin.ts' });
    await resourceWorkflow(root, { headless: true }, next.planId);
    await expect(access(join(out, 'admin.ts'))).rejects.toThrow();
    const previous = await resourceWorkflow(root);
    await writeFile(file, source.replace('note:', 'label:'));
    await expect(resourceWorkflow(root, {}, previous.planId)).rejects.toThrow();
    await writeFile(file, source);
    await writeFile(join(out, 'client.ts'), 'custom');
    const conflict = await resourceWorkflow(root);
    await expect(resourceWorkflow(root, {}, conflict.planId)).rejects.toThrow('conflict');
    expect(await readFile(join(out, 'client.ts'), 'utf8')).toBe('custom');
    expect(await readFile(action, 'utf8')).toBe("export const actionName='cancel';");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
