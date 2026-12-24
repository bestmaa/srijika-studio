import { mkdir, mkdtemp, realpath, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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

const field = 'orders/field/note';

async function mixedWorkspace() {
  const root = await fixture();
  await writeFile(join(root, 'package.json'), '{"private":true,"packageManager":"pnpm@11.18.0"}');
  await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
  const projects = [];
  for (const { id, root: path, kind } of apps) {
    const dir = join(root, path);
    if (kind === 'api') {
      await mkdir(join(dir, 'src/features/orders'), { recursive: true });
      await writeFile(
        join(dir, 'src/features/orders/orders.resource.ts'),
        "export default {id: 'orders', fields: {id: {type:'uuid',primary:true}, note: {type:'text',writable:true}}, operations: {list:{policy:'staff'}}} as const;",
      );
      continue;
    }
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ name: id, scripts: { dev: 'vite' } }),
    );
    await writeFile(
      join(dir, 'srijika.config.json'),
      JSON.stringify({
        sourceOfTruth: 'tsx',
        entry: 'src/Home.ui.tsx',
        architecture: { profile: 'feature-slot-part-v1' },
      }),
    );
    await writeFile(join(dir, 'src/Home.ui.tsx'), 'export function HomeUI() {return <main/>;}\n');
    projects.push({ id, root: path, framework: 'vite', testPort: 4174 + projects.length });
  }
  const api = join(root, 'apps/api');
  const client = await connect(api);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const output = () => JSON.parse(String(log.mock.lastCall?.[0])) as unknown;
  const direct = ['context', field, '--compact', '--project', api];
  const parent = ['context', field, '--compact', '--project', root, '--app', 'api'];
  const request = () =>
    client.callTool({ name: 'srijika_context', arguments: { selector: field, compact: true } });
  const manifest = join(root, 'srijika.workspace.json');
  return { root, api, output, direct, parent, request, manifest, projects };
}

it('blocks a partial registry before writing and preserves both API routes and the connected project', async () => {
  const { root, output, direct, parent, request } = await mixedWorkspace();
  const files = async () => {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return Promise.all(
      entries
        .filter((e) => e.isFile())
        .map(async (e) => {
          const path = join(e.parentPath, e.name);
          return [path, await readFile(path, 'utf8')];
        }),
    );
  };
  const before = await files();
  expect(await runSrijikaCli(parent)).toBe(0);
  const page = output();
  expect(JSON.stringify(page)).toContain(field);
  const init = ['workspace', 'init', root];
  expect(await runSrijikaCli([...init, '--dry-run', '--json'])).toBe(1);
  expect(output()).toMatchObject({
    dryRun: true,
    blocked: true,
    omittedRoots: [{ root: 'apps/api', kind: 'api' }],
    created: [],
  });
  expect(JSON.stringify(output())).toContain('--project');
  await expect(runSrijikaCli(init)).rejects.toThrow(/apps\/api.*workspace discover/);
  expect(await runSrijikaCli(['workspace', 'discover', root, '--json'])).toBe(0);
  expect(output()).toMatchObject({ source: 'scan', apps });
  for (const args of [parent, direct]) {
    expect(await runSrijikaCli(args)).toBe(0);
    expect(output()).toEqual(page);
  }
  expect((await request()).structuredContent).toEqual({ result: page });
  expect(await files()).toEqual(before);
});

it('respects a v1 project list while allowing a direct independent API and rechecking invalid parents', async () => {
  const { root, output, direct, parent, request, manifest, projects } = await mixedWorkspace();
  expect(await runSrijikaCli(direct)).toBe(0);
  const page = output();
  const v1 = JSON.stringify({ version: 1, packageManager: 'pnpm', projects });
  await writeFile(manifest, v1);
  await expect(runSrijikaCli(parent)).rejects.toThrow(/Invalid app/);
  expect(await runSrijikaCli(direct)).toBe(0);
  expect(output()).toEqual(page);
  expect((await request()).structuredContent).toEqual({ result: page });
  for (const flag of [[], ['--dry-run']])
    await expect(runSrijikaCli(['workspace', 'init', root, ...flag])).rejects.toThrow(
      /already exists/,
    );
  expect(await readFile(manifest, 'utf8')).toBe(v1);
  await writeFile(manifest, '{');
  await expect(runSrijikaCli(direct)).rejects.toThrow(/Invalid JSON/);
  expect((await request()).isError).toBe(true);
});

it('separates a sibling API from the declared service graph and rechecks membership on each request', async () => {
  const { root, api, output, direct, request, manifest } = await mixedWorkspace();
  expect(await runSrijikaCli(direct)).toBe(0);
  const page = output();
  await mkdir(join(root, 'apps/main'));
  await writeFile(join(root, 'apps/main/package.json'), '{}');
  await writeFile(
    manifest,
    JSON.stringify({
      version: 2,
      packageManager: 'pnpm',
      apps: [{ id: 'main', kind: 'api', root: 'apps/main', host: 'localhost', mount: '/api' }],
    }),
  );
  expect(await runSrijikaCli(direct)).toBe(0);
  expect(output()).toEqual(page);
  expect((await request()).structuredContent).toEqual({ result: page });
  await writeFile(join(api, 'package.json'), '{}');
  await writeFile(
    manifest,
    JSON.stringify({
      version: 2,
      packageManager: 'pnpm',
      apps: [{ id: 'api', kind: 'api', root: 'apps/api', host: 'localhost', mount: '/api' }],
    }),
  );
  await expect(runSrijikaCli(direct)).rejects.toThrow(/service workspace root/);
  expect((await request()).isError).toBe(true);
  expect(await runSrijikaCli(['context', field, '--project', root, '--compact'])).toBe(0);
  expect(JSON.stringify(output())).toContain('apps/api/src/features/orders');
});
