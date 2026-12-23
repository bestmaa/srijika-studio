import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';

const discover = 'srijika_workspace_discover';
const apps = [
  { id: 'admin', root: 'apps/admin', kind: 'react' },
  { id: 'api', root: 'apps/api', kind: 'api' },
  { id: 'operations', root: 'apps/operations', kind: 'react' },
];

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'discover-apps-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const app of apps) {
    const dir = join(root, app.root);
    await mkdir(join(dir, 'src'), { recursive: true });
    const marker = app.kind === 'api' ? 'srijika.database.json' : 'srijika.config.json';
    await writeFile(join(dir, marker), '{}');
    await writeFile(join(dir, 'src', app.id + '.ts'), 'export const price = 12;\n');
  }
  return root;
}

async function connect(projectRoot: string) {
  const server = createSrijikaMcpServer({ projectRoot, profile: 'context' });
  const client = new Client({ name: 'workspace-test', version: '1' });
  const [input, output] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(output), client.connect(input)]);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  return client;
}

it('lists marked apps and refuses implicit, missing or out-of-bounds context roots', async () => {
  const root = await fixture();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  expect(await runSrijikaCli(['workspace', 'discover', root, '--json'])).toBe(0);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({ source: 'scan', apps });
  log.mockClear();
  const graph = ['context', '--graph', '--project', root];
  await expect(runSrijikaCli(graph)).rejects.toThrow(
    /--app.*apps\/admin.*apps\/api.*apps\/operations/,
  );
  await expect(runSrijikaCli([...graph, '--app', '../api'])).rejects.toThrow(/Invalid app/);
  expect(log).not.toHaveBeenCalled();
  expect(await runSrijikaCli([...graph, '--app', 'operations'])).toBe(0);
  const output = String(log.mock.lastCall?.[0]);
  expect(output).toContain('file/src/operations.ts');
  expect(output).not.toMatch(/(?:api|admin)\.ts/);
  await expect(runSrijikaCli([...graph, '--app', 'api'])).rejects.toThrow(/Check --project.*--app/);
  await mkdir(join(root, 'apps/api/src/features'));
  expect(await runSrijikaCli([...graph, '--app', 'api'])).toBe(0);
  expect(String(log.mock.lastCall?.[0])).toContain('file/src/api.ts');
  const missing = join(root, 'missing');
  const args = ['context', 'orders', '--project', missing];
  await expect(runSrijikaCli(args)).rejects.toThrow(/does not exist.*--project/);
  await mkdir(join(missing, 'empty'), { recursive: true });
  await expect(runSrijikaCli(args)).rejects.toThrow(/No marked Srijika project.*--project/);
  expect(await runSrijikaCli(['workspace', 'discover', missing, '--json'])).toBe(1);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({ apps: [] });
});

it('offers only read-only discovery at the parent and binds context after explicit reconnection', async () => {
  const root = await fixture();
  const client = await connect(root);
  const tools = (await client.listTools()).tools;
  expect(tools.map((tool) => tool.name)).toEqual([discover]);
  expect(tools[0]?.annotations?.readOnlyHint).toBe(true);
  const result = await client.callTool({ name: discover, arguments: {} });
  expect(result.structuredContent).toMatchObject({ source: 'scan', apps });
  expect(JSON.stringify(result)).toContain('--project');
  expect(JSON.stringify(result)).not.toContain(root);
  expect((await client.callTool({ name: discover, arguments: { root: '..' } })).isError).toBe(true);
  const selected = await connect(join(root, 'apps/admin'));
  const context = await selected.callTool({
    name: 'srijika_context',
    arguments: { selector: 'file:src/admin.ts' },
  });
  expect(context.isError).toBeFalsy();
  expect(JSON.stringify(context.structuredContent)).toContain('src/admin.ts');
  expect(JSON.stringify(context.structuredContent)).not.toContain('operations.ts');
  await writeFile(join(root, 'apps/admin/srijika.browser.json'), '{}');
  const ambiguous = await selected.callTool({
    name: 'srijika_context',
    arguments: { selector: 'file:src/admin.ts' },
  });
  expect(ambiguous.isError).toBe(true);
  expect((await client.callTool({ name: discover, arguments: {} })).isError).toBe(true);
});

it('provides guidance for missing and empty directories without leaking absolute paths', async () => {
  const root = await fixture();
  const path = join(root, 'missing');
  const client = await connect(path);
  const run = () => client.callTool({ name: discover, arguments: {} });
  const missing = await run();
  expect(missing.isError).toBe(true);
  expect(JSON.stringify(missing.content)).toContain('--project');
  expect(JSON.stringify(missing.content)).not.toContain(root);
  await mkdir(path);
  const empty = await run();
  expect(empty.structuredContent).toMatchObject({ source: 'scan', apps: [] });
  expect(JSON.stringify(empty.content)).toContain('No marked');
});
