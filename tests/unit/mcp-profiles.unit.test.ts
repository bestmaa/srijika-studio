import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  createSrijikaMcpServer,
  type SrijikaMcpServerOptions,
} from '../../packages/mcp-server/src';
import { serverArguments } from '../../packages/mcp-server/src/profiles';

const projectRoot = fileURLToPath(new URL('../../examples/native-gateways/', import.meta.url));
const context = [
  'srijika_task',
  'srijika_focus',
  'srijika_context',
  'srijika_project_checks',
  'srijika_preview',
];
const loader = 'srijika_load_tools';
const size = (definitions: unknown) => Buffer.byteLength(JSON.stringify(definitions), 'utf8');

async function connect(options: SrijikaMcpServerOptions) {
  const server = createSrijikaMcpServer({ projectRoot, ...options });
  const client = new Client({ name: 'srijika-profiles-test', version: '1' });
  const [input, output] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(output), client.connect(input)]);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  return {
    client,
    list: async () => (await client.listTools()).tools,
    call: (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args }),
  };
}

it('keeps the default surface and reduces serialized definitions for read-only use', async () => {
  const defaults = await (await connect({})).list();
  expect(defaults).toEqual(await (await connect({ profile: 'full' })).list());
  expect(defaults).toHaveLength(41);
  const read = await connect({ profile: 'context' });
  const tools = await read.list();
  expect(tools.map(({ name }) => name)).toEqual(context);
  expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
  expect(size(tools)).toBeLessThan(size(defaults) / 4);
  for (const name of [
    loader,
    'srijika_backend_apply',
    'srijika_apply_code_structure',
    'srijika_get_capabilities',
  ]) {
    expect((await read.call(name, { group: 'studio' })).isError).toBe(true);
  }
  expect((await read.call('srijika_context', { selector: 'orders', limit: 0 })).isError).toBe(true);
});

it('loads only permitted schemas on request and isolates each connection', async () => {
  const args = serverArguments([
    '--project',
    projectRoot,
    '--profile=discover',
    '--groups',
    'backend,code',
  ]);
  const first = await connect(args);
  const second = await connect(args);
  const changed = vi.fn();
  first.client.setNotificationHandler(ToolListChangedNotificationSchema, changed);
  const before = await first.list();
  expect(before.map(({ name }) => name)).toEqual([...context, loader]);
  expect(before.at(-1)?.inputSchema.properties?.['group']).toMatchObject({
    enum: ['backend', 'code'],
  });
  for (const invalid of [
    { group: 'studio' },
    { group: 'backend', root: '..' },
    { group: 'full' },
  ]) {
    expect((await first.call(loader, invalid)).isError).toBe(true);
  }
  expect(await first.list()).toEqual(before);
  expect((await first.call(loader, { group: 'backend' })).isError).toBeUndefined();
  expect(changed).toHaveBeenCalled();
  const after = await first.list();
  expect(size(after)).toBeGreaterThan(size(before));
  expect(after.filter((tool) => tool.name !== loader)).toEqual(
    await (await connect({ profile: 'backend' })).list(),
  );
  expect(after.map((t) => t.name)).toContain('srijika_backend_inspect');
  expect(
    (await first.call('srijika_backend_inspect', { node: 'orders/operation/quote' })).isError,
  ).toBe(true);
  expect(
    (await first.call('srijika_backend_inspect', { target: 'go', node: 'orders/operation/quote' }))
      .isError,
  ).toBeUndefined();
  expect((await first.call('srijika_backend_apply', { planId: 'incorrect' })).isError).toBe(true);
  expect((await first.call(loader, { group: 'backend' })).isError).toBeUndefined();
  expect(await first.list()).toEqual(after);
  expect(await second.list()).toEqual(before);
  expect((await first.call(loader, { group: 'code' })).isError).toBeUndefined();
  expect((await first.list()).map((t) => t.name)).toContain('srijika_apply_code_structure');
});

it('preserves marker checks for an unavailable backend', async () => {
  const { list, call } = await connect({
    profile: 'discover',
    groups: ['backend'],
    projectRoot: fileURLToPath(new URL('./', import.meta.url)),
  });
  expect((await call(loader, { group: 'backend' })).isError).toBe(true);
  expect((await list()).map((tool) => tool.name)).toEqual(['srijika_workspace_discover', loader]);
});

it.each([
  ['studio', 'srijika_get_capabilities'],
  ['migration', 'srijika_create_react_migration'],
  ['code', 'srijika_apply_code_structure'],
  ['backend', 'srijika_backend_apply'],
] as const)('restricts %s to its own group and context', async (profile, expected) => {
  const names = (await (await connect({ profile })).list()).map((tool) => tool.name);
  expect(names).toEqual(expect.arrayContaining([...context, expected]));
  for (const other of [
    loader,
    'srijika_get_capabilities',
    'srijika_create_react_migration',
    'srijika_apply_code_structure',
    'srijika_backend_apply',
  ]) {
    if (other !== expected) expect(names).not.toContain(other);
  }
});

it('rejects malformed selections before opening a connection', () => {
  for (const args of [
    ['--profile'],
    ['--profile='],
    ['--profile', 'typo'],
    ['--profile=discover'],
    ['--groups=code'],
    ['--profile=context', '--groups=studio'],
    ['--profile=context', '--profile=full'],
    ['--profile=discover', '--groups=code,code'],
    ['--profile=discover', '--groups=backend,unknown'],
    ['--project', '--profile=context'],
  ])
    expect(() => serverArguments(args)).toThrow();
  expect(() => createSrijikaMcpServer({ profile: 'context', groups: ['studio'] })).toThrow();
});
