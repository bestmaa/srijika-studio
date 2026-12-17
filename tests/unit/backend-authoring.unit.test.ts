import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { mkdtemp, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import {
  createServiceWorkspace,
  planBackendEdit,
  applyBackendEdit,
} from '../../packages/developer-engine/src';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';

const planOptions = process.platform === 'win32' ? { timeout: 15_000 } : {};

it('uses one bounded inspection and reviewed edit across CLI and MCP', planOptions, async () => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), 'srijika-author-'))),
    root = join(tmp, 'shop');
  await createServiceWorkspace(root, 'pglite', ['seller']);
  const server = createSrijikaMcpServer({ projectRoot: root });
  const client = new Client({ name: 'backend-fixture', version: '1' });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(host);
    await client.connect(caller);
    const graph = await client.callTool({
      name: 'srijika_backend_inspect',
      arguments: { node: 'orders/field/note', limit: 1 },
    });
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runSrijikaCli([
        'backend',
        'impact',
        root,
        '--node',
        'orders/field/note',
        '--limit',
        '1',
      ]);
      expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toEqual(
        CallToolResultSchema.parse(graph).structuredContent?.['result'],
      );
    } finally {
      output.mockRestore();
    }
    const change = { resource: 'orders', operation: 'delete', enabled: true, policy: 'editor' };
    const first = await planBackendEdit(root, change);
    const preview = await client.callTool({ name: 'srijika_backend_plan', arguments: { change } });
    expect(CallToolResultSchema.parse(preview).structuredContent?.['result']).toEqual(first);
    const config = join(root, 'apps/api/srijika.server.ts'),
      original = await readFile(config, 'utf8');
    const file = join(root, 'apps/api/src/features/orders/orders.resource.ts');
    await writeFile(file, (await readFile(file, 'utf8')) + '\n');
    const stale = await client.callTool({
      name: 'srijika_backend_apply',
      arguments: { change, planId: first.planId },
    });
    expect(stale.isError).toBe(true);
    const plan = await planBackendEdit(root, change);
    expect(
      (
        await client.callTool({
          name: 'srijika_backend_apply',
          arguments: { change, planId: plan.planId },
        })
      ).isError,
    ).not.toBe(true);
    expect(await readFile(file, 'utf8')).toContain('"delete"');
    const off = { resource: 'orders', operation: 'delete', enabled: false };
    await applyBackendEdit(root, off, (await planBackendEdit(root, off)).planId);
    const flag = { resource: 'orders', field: 'note', flag: 'filter', enabled: false };
    await applyBackendEdit(root, flag, (await planBackendEdit(root, flag)).planId);
    const again = await planBackendEdit(root, flag);
    expect((await applyBackendEdit(root, flag, again.planId)).changed).toBe(false);
    expect(await readFile(config, 'utf8')).toBe(original);
  } finally {
    await client.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  }
});

it('uses the project selected in Studio without passing its path through a command shim', async () => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), 'srijika-studio-plan-')));
  const root = join(tmp, 'shop & tools');
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await createServiceWorkspace(root, 'pglite', []);
    vi.stubEnv('SRIJIKA_STUDIO_PROJECT_ROOT', root);
    const args = [
      'backend',
      'plan',
      '--studio-root',
      '--operation',
      'delete',
      '--resource',
      'orders',
      '--enabled',
      'true',
      '--policy',
      'editor',
    ];
    await runSrijikaCli(args);
    expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toEqual(
      await planBackendEdit(root, {
        operation: 'delete',
        resource: 'orders',
        enabled: true,
        policy: 'editor',
      }),
    );
    vi.stubEnv('SRIJIKA_STUDIO_PROJECT_ROOT', '');
    await expect(runSrijikaCli(args)).rejects.toThrow('absolute project directory');
  } finally {
    vi.unstubAllEnvs();
    output.mockRestore();
    await rm(tmp, { recursive: true, force: true });
  }
});
