import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import { BackendImpactIndex, traceImpact } from '../src/backend/impact.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';
import { planBackendMigration } from '../src/backend/migrations.js';

it('traces resource changes into consumers, handles cycles and matches a fresh rebuild after edits', async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'srijika-impact-')));
  const root = join(temp, 'shop');
  const cache = new BackendImpactIndex();
  try {
    await createServiceWorkspace(root, 'pglite', ['admin', 'seller']);
    const api = join(root, 'apps/api'),
      orders = join(api, 'src/features/orders');
    const file = join(orders, 'orders.resource.ts');
    const source = (await readFile(file, 'utf8'))
      .replace('note:', 'status:')
      .replace("update:{policy:'editor'}", "update:{policy:'editor'},cancel:{policy:'editor'}");
    await writeFile(file, source);
    await mkdir(join(orders, 'operations/cancel'), { recursive: true });
    const cancelFile = 'apps/api/src/features/orders/operations/cancel/cancel.action.ts';
    await writeFile(join(root, cancelFile), "export const field='status';\n");
    const customers = join(api, 'src/features/customers');
    await mkdir(customers);
    await writeFile(
      join(customers, 'customers.resource.ts'),
      "export default {id:'customers',fields:{id:{type:'uuid',primary:true}},operations:{read:{policy:'public'}}};",
    );
    await planBackendMigration(api);
    await writeFile(join(root, 'cancel.test.ts'), "export const operation='cancel';\n");
    await writeFile(
      join(root, 'srijika.connections.json'),
      JSON.stringify({
        version: 1,
        nodes: [
          {
            id: 'test/cancel',
            kind: 'test',
            label: 'Cancel test',
            file: 'cancel.test.ts',
            line: 1,
          },
        ],
        edges: [
          {
            from: 'test/cancel',
            to: 'orders/operation/cancel',
            reason: 'Verifies cancellation',
            file: 'cancel.test.ts',
            line: 1,
          },
          {
            from: 'orders/operation/cancel',
            to: 'orders/field/status',
            reason: 'Checks order status',
            file: cancelFile,
            line: 1,
          },
          {
            from: 'orders/operation/cancel',
            to: 'test/cancel',
            reason: 'Lists its verification fixture',
            file: cancelFile,
            line: 1,
          },
        ],
      }),
    );
    const first = (await loadBackendImpact(root, cache)).graph;
    expect((await loadBackendImpact(root, cache)).graph).toEqual(first);
    const impact = traceImpact(first, 'orders/field/status', 'downstream', { limit: 100 });
    const affected = impact.items.map((i) => i.node.id);
    expect(affected).toEqual(
      expect.arrayContaining([
        'test/cancel',
        'orders/filter/status',
        'orders/operation/cancel',
        'migration/000001',
        'screen/admin/orders',
        'screen/seller/apps/seller/app/page.jsx',
        'orders/external',
      ]),
    );
    expect(affected.some((id) => id.startsWith('customers/'))).toBe(false);
    expect(new Set(affected).size).toBe(affected.length);
    expect(impact.items.find((i) => i.node.id === 'test/cancel')?.path.at(-1)?.location.file).toBe(
      'cancel.test.ts',
    );
    const page = traceImpact(first, 'orders/field/status', 'downstream', { limit: 1 });
    expect(page.nextOffset).toBe(1);
    await writeFile(file, source.replace('status:', 'state:'));
    await expect(loadBackendImpact(root, cache)).rejects.toThrow('Unknown graph endpoint');
    await writeFile(
      join(root, 'srijika.connections.json'),
      JSON.stringify({ version: 1, nodes: [], edges: [] }),
    );
    const updated = (await loadBackendImpact(root, cache)).graph;
    expect(updated).toEqual((await loadBackendImpact(root)).graph);
    expect(() =>
      traceImpact(updated, 'orders/field/state', 'upstream', { revision: first.revision }),
    ).toThrow('Stale');
    expect(() => traceImpact(updated, 'orders/field/status', 'upstream')).toThrow('Unknown');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 30000);
