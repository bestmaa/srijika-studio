import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import ts from 'typescript';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  discoverWorkspaceApps,
  parseMixedWorkspace,
  loadWorkspaceGraph,
  focusedWorkspaceContext,
  planWorkspaceBuild,
  initializeBackend,
  generateServiceBindings,
  verifyWorkspaceContract,
  traceWorkspaceGraph,
} from '../../packages/developer-engine/src';
import { writeBuildFile } from '../fixtures/mixed-build';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'service-links-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const save = (name: string, data: string) => writeBuildFile(root, name, data);
  const registry = (apps: unknown[]) =>
    save('srijika.workspace.json', JSON.stringify({ version: 3, apps }));
  await save('web/srijika.config.json', '{"sourceOfTruth":"tsx","entry":"src/Home.ui.tsx"}');
  await save('web/src/Orders.test.ts', 'export const fixture=1;');
  return { root, save, registry };
}

it('validates declared service identity, versions and links', () => {
  const app = { kind: 'api', id: 'shop', root: 'api', owner: 'sales', contractVersion: '1.0.4' };
  for (const bad of [
    { dependsOn: ['invalid'] },
    { dependsOn: ['shop'] },
    { dependsOn: ['web', 'web'] },
    { contractVersion: 'v1' },
    { owner: '../a' },
  ])
    expect(() =>
      parseMixedWorkspace(
        JSON.stringify({
          version: 3,
          apps: [
            { ...app, ...bad },
            { kind: 'react', id: 'web', root: 'web' },
          ],
        }),
      ),
    ).toThrow();
});

it('walks a Rust to Go to React chain and bounds context without losing the test', async () => {
  const { root, save, registry } = await fixture();
  const apps = [
    { kind: 'api', id: 'prices', root: 'rust', dependsOn: [] },
    { kind: 'api', id: 'orders', root: 'go', dependsOn: ['prices'] },
    { kind: 'react', id: 'shop', root: 'web', dependsOn: ['orders'] },
    { kind: 'package', id: 'other', root: 'utility', dependsOn: [] },
  ];
  await registry(apps);
  await save('rust/Cargo.toml', '[package]\nname="prices"\nversion="0.1.0"\nedition="2021"\n');
  await save('rust/srijika.rust.json', '{"version":1}');
  await save('rust/src/lib.rs', 'pub fn price() -> u64 { 4 }');
  await save('go/go.mod', 'module example.org/orders\n\ngo 1.24\n');
  await save('go/srijika.go.json', '{"version":1}');
  await save('go/src/orders.go', 'package orders\nfunc Ready() bool {return true}\n');
  await save('utility/package.json', '{"name":"utility","main":"index.js"}');
  await save('utility/index.ts', 'export const title="utility";');
  const graph = await loadWorkspaceGraph(root);
  const node = graph.nodes.find((n) => n.location.file === 'rust/src/lib.rs')!.id;
  const trace = traceWorkspaceGraph(graph, node);
  expect(trace).toContain('shop::file/src/Orders.test.ts');
  expect(trace.some((id) => id.startsWith('other::'))).toBe(false);
  const page = focusedWorkspaceContext(graph, { node, tokens: 256 });
  expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(768);
  expect(page.truncated).toBe(true);
  expect(page.tests).toBeGreaterThan(0);
  const next = focusedWorkspaceContext(graph, {
    node,
    offset: page.nextOffset!,
    revision: page.revision,
  });
  expect([...page.items, ...next.items].map((item) => item.id)).toEqual(trace);
  expect(() => focusedWorkspaceContext(graph, { node, offset: 1, revision: 'stale' })).toThrow();
  const plan = await planWorkspaceBuild(root, { changed: ['rust/src/lib.rs'] });
  expect(plan.targets.map((t) => t.id)).toEqual(['prices', 'orders', 'shop']);
  expect(plan.complete).toBe(false);
  expect((await planWorkspaceBuild(root, { full: true })).targets).toHaveLength(4);
  await save('web/src/Orders.test.ts', 'fetch(window.location.pathname);');
  expect((await planWorkspaceBuild(root, { changed: ['rust/src/lib.rs'] })).fallback).toBe(true);
  await registry(apps.map(({ kind, id, root }) => ({ kind, id, root })));
  expect((await loadWorkspaceGraph(root)).requiresFullVerification).toBe(true);
});

it('binds equal contracts to distinct mounts and catches breaking changes before regeneration', async () => {
  const { root, save, registry } = await fixture();
  const providers = ['east', 'west'];
  for (const id of providers) {
    await save(id + '/package.json', '{}');
    await initializeBackend(join(root, id), 'sqlite');
    await save(
      id + '/src/features/orders/orders.resource.ts',
      "export default {id:'orders',fields:{id:{type:'uuid',primary:true},hidden:{type:'text',private:true},note:{type:'text'}},operations:{list:{policy:'read'}}};",
    );
  }
  const apps = [
    ...providers.map((id) => ({
      kind: 'api',
      id,
      root: id,
      mount: '/' + id,
      owner: 'team',
      contractVersion: '1.0.0',
    })),
    { kind: 'react', id: 'shop', root: 'web', dependsOn: providers },
  ];
  await registry(apps);
  const { directory, files } = await generateServiceBindings(root, 'shop');
  expect((await generateServiceBindings(root, 'shop')).directory).toBe(directory);
  const get = (name: string) => readFile(join(root, directory, name), 'utf8');
  for (const file of files) expect(await get(file)).not.toContain('hidden');
  const js = ts.transpileModule(await get('services.ts'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  await save(
    'run.mjs',
    js
      .replaceAll("from './services/", "from './" + directory + '/services/')
      .replaceAll('/client.js', '/client.mjs'),
  );
  const calls: string[] = [];
  const config = {
    baseUrl: 'http://example.invalid',
    fetch: (url: URL) => {
      calls.push(url.pathname);
      return Response.json({ data: [], page: { limit: 25, offset: 0, hasMore: false } });
    },
  };
  type Factory = {
    createServices: (
      input: unknown,
    ) => Record<'east' | 'west', { orders: { list: () => Promise<unknown> } }>;
  };
  const runtime = (await import(
    /* @vite-ignore */ pathToFileURL(join(root, 'run.mjs')).href
  )) as Factory;
  const clients = runtime.createServices({ east: config, west: config });
  await clients.east.orders.list();
  await clients.west.orders.list();
  expect(calls).toEqual(['/east/api/orders', '/west/api/orders']);
  for (const id of providers)
    await save('web/src/services/' + id + '/client.ts', await get('services/' + id + '/client.ts'));
  const graph = await loadWorkspaceGraph(root);
  const trace = traceWorkspaceGraph(graph, 'east::orders/field/note');
  expect(trace).toContain('shop::file/src/services/east/client.ts');
  expect(trace).not.toContain('shop::file/src/services/west/client.ts');
  await save('binding.json', await get('services/east/binding.json'));
  expect((await verifyWorkspaceContract(root, 'east', 'binding.json')).passed).toBe(true);
  await registry(apps.map((a) => (a.id === 'east' ? { ...a, mount: '/elsewhere' } : a)));
  expect(
    (await verifyWorkspaceContract(root, 'east', 'binding.json')).breakingChanges,
  ).toContainEqual(expect.objectContaining({ reason: 'Service mount changed' }));
  await expect(verifyWorkspaceContract(root, 'west', 'binding.json')).rejects.toThrow(
    /selected service/,
  );
  await registry(apps);
  await save('approved.json', await get('services/east/contract.json'));
  expect((await verifyWorkspaceContract(root, 'east', 'approved.json')).passed).toBe(true);
  await save(
    'east/src/features/orders/orders.resource.ts',
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{list:{policy:'read'}}};",
  );
  expect(await verifyWorkspaceContract(root, 'east', 'approved.json')).toMatchObject({
    passed: false,
    consumers: ['shop'],
  });
  const stale = await loadWorkspaceGraph(root);
  expect(stale.requiresFullVerification).toBe(true);
  expect(traceWorkspaceGraph(stale, 'west::orders/field/note')).not.toContain(
    'shop::file/src/services/east/client.ts',
  );
  await registry(apps.map(({ kind, id, root }) => ({ kind, id, root })));
  const undeclared = await loadWorkspaceGraph(root);
  expect(undeclared.requiresFullVerification).toBe(true);
  expect(traceWorkspaceGraph(undeclared, 'west::orders/field/note')).not.toContain(
    'shop::file/src/services/east/client.ts',
  );
  await registry(apps);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  expect(
    await runSrijikaCli([
      'workspace',
      'contracts',
      root,
      '--app',
      'east',
      '--previous',
      'approved.json',
      '--json',
    ]),
  ).toBe(1);
  expect(await runSrijikaCli(['workspace', 'bind', root, '--app', 'shop', '--json'])).toBe(0);
  expect(
    await runSrijikaCli([
      'workspace',
      'graph',
      root,
      '--node',
      'east::mixed/root',
      '--compact',
      '--tokens',
      '500',
    ]),
  ).toBe(0);
}, 30000);
it('applies provider and parent disclosure rules to metadata and dependency IDs', async () => {
  const { root, save, registry } = await fixture();
  await save('provider/package.json', '{}');
  await initializeBackend(join(root, 'provider'), 'sqlite');
  await registry([
    { kind: 'api', id: 'hidden-id', root: 'provider', owner: 'internal-team' },
    { kind: 'react', id: 'shop', root: 'web', dependsOn: ['hidden-id'] },
  ]);
  await save(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludeText: ['internal-team', 'private-baseline'] }),
  );
  expect(JSON.stringify(await discoverWorkspaceApps(root))).not.toContain('internal-team');
  await expect(generateServiceBindings(root, 'shop')).rejects.toThrow(/withheld/);
  await save(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['private-baseline'] }),
  );
  await expect(
    verifyWorkspaceContract(root, 'hidden-id', 'private-baseline/sample.json'),
  ).rejects.toThrow(/withheld/);
  await save(
    'provider/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludeText: ['hidden-id'] }),
  );
  expect(JSON.stringify(await discoverWorkspaceApps(root))).not.toContain('hidden-id');
  expect(JSON.stringify(await loadWorkspaceGraph(root))).not.toContain('hidden-id');
  const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => output.mockRestore());
  await runSrijikaCli(['workspace', 'inspect', root, '--project-id', 'shop', '--json']);
  expect(output.mock.calls.flat().join('')).toContain('[withheld]');
  expect(output.mock.calls.flat().join('')).not.toContain('hidden-id');
});
