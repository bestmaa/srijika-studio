import { mkdtemp, realpath, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createSrijikaMcpServer,
  type SrijikaMcpServerOptions,
} from '../../packages/mcp-server/src/server';
import { serverArguments } from '../../packages/mcp-server/src/profiles';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { projectProviders } from '../../packages/developer-engine/src/project-providers';
import { readProviderOutput } from '../../packages/developer-engine/src/extension-providers';
import { extensionSupport } from '../../packages/developer-engine/src/extension-runtime';
import {
  createExtensionRequest,
  type ExtensionManifest,
} from '../../packages/developer-engine/src/extension';
const available = (await extensionSupport()).supported;
let root: string;
const manifest: ExtensionManifest = {
  protocol: 1,
  id: 'catalog',
  version: '1.0.0',
  capabilities: ['context', 'build', 'test'],
  permissions: ['read'],
};
const provider = {
  manifest,
  mode: 'trusted-js',
  module: 'inventory.mjs',
  sources: ['data/items.txt'],
};
const config = { version: 1, project: 'market', providers: [provider] };
const build = { name: 'catalog.build', subject: 'items' };
const context = { ...build, name: 'catalog.context' };
const test = { ...build, name: 'catalog.test' };
const file = 'srijika.providers.json';
const log = (data: unknown) => {
  if (process.env['SRIJIKA_PROVIDERS_BENCHMARK']) console.log(JSON.stringify(data));
};
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'extra-provider-')));
  await mkdir(join(root, 'data'));
  await writeFile(join(root, 'data/items.txt'), 'Apple\nKiwi\n');
  await writeFile(
    join(root, 'inventory.mjs'),
    await readFile(new URL('../fixtures/providers/inventory.mjs.in', import.meta.url)),
  );
  await writeFile(join(root, file), JSON.stringify(config));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});
async function connect(opts: SrijikaMcpServerOptions) {
  const server = createSrijikaMcpServer({ projectRoot: root, ...opts });
  const client = new Client({ name: 'provider-fixture', version: '1' });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  await server.connect(host);
  await client.connect(caller);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
it('adds an on-demand group only when requested and forbids self-granted remote execution', async () => {
  const options = serverArguments(['--profile', 'discover', '--groups', 'providers']);
  expect(() => serverArguments(['--provider-approval', 'a'.repeat(64)])).toThrow();
  expect(() => serverArguments(['--profile', 'providers', '--provider-work'])).toThrow();
  const { client, close } = await connect(options);
  try {
    const schema = async () => JSON.stringify((await client.listTools()).tools);
    const before = await schema();
    expect(before).not.toContain('srijika_provider_list');
    await client.callTool({ name: 'srijika_load_tools', arguments: { group: 'providers' } });
    const after = await schema();
    expect(after).toContain('srijika_provider_list');
    const ask = (args: Record<string, unknown>) =>
      client.callTool({ name: 'srijika_provider', arguments: args });
    expect(JSON.stringify((await ask(build)).content)).toContain('planId');
    expect((await ask({ ...build, run: true })).isError).toBe(true);
    expect((await ask({ ...build, run: true, approval: 'a'.repeat(64) })).isError).toBe(true);
    log({ before: Buffer.byteLength(before), after: Buffer.byteLength(after) });
  } finally {
    await close();
  }
});
it('rejects stale plans, duplicate names, hidden inputs, cancellation and revoked access before execution', async () => {
  const host = projectProviders(root);
  expect((await host.list())[0]?.names).toEqual([
    'catalog.context',
    'catalog.build',
    'catalog.test',
  ]);
  const approval = (await host.preview(build)).planId;
  await expect(host.run(build, { approval, signal: AbortSignal.abort() })).rejects.toThrow();
  await expect(host.run(build, { approval, readOnly: true })).rejects.toThrow();
  await expect(host.run(build, { approval, permitted: () => false })).rejects.toThrow();
  await writeFile(join(root, 'data/items.txt'), 'New\n');
  await expect(host.run(build, { approval })).rejects.toThrow();
  await writeFile(
    join(root, 'data/srijika.disclosure.json'),
    JSON.stringify({ version: 1, excerpts: false }),
  );
  await expect(host.preview(context)).rejects.toThrow();
  await writeFile(join(root, file), JSON.stringify({ ...config, providers: [provider, provider] }));
  await expect(host.list()).rejects.toThrow();
});
it('rejects wrong revisions, external references and oversized outputs', () => {
  const req = createExtensionRequest(manifest, {
    id: 'demo',
    capability: 'context',
    project: { id: 'market', revision: 'a'.repeat(64) },
    input: { version: 1, subject: 'item', sources: [{ file: 'items.txt', text: 'X' }] },
  });
  const reply = {
    protocol: 1 as const,
    extension: 'catalog',
    id: req.id,
    status: 'ok' as const,
    revision: req.project.revision,
    output: { kind: 'context', references: [{ file: 'items.txt', line: 1 }] },
  };
  expect(readProviderOutput(req, reply)).toEqual(reply.output);
  expect(() => readProviderOutput(req, { ...reply, revision: 'b'.repeat(64) })).toThrow();
  expect(() =>
    readProviderOutput(req, {
      ...reply,
      output: { kind: 'context', references: [{ file: 'other.txt', line: 1 }] },
    }),
  ).toThrow();
  expect(() =>
    readProviderOutput(
      { ...req, capability: 'build' },
      { ...reply, output: { kind: 'build', outputs: [{ name: 'a', text: 'x'.repeat(17000) }] } },
    ),
  ).toThrow();
});
it('runs an external provider through the CLI and reuses only approved same-session build results', async () => {
  const host = projectProviders(root);
  const approval = (await host.preview(build)).planId;
  if (!available) {
    await expect(host.run(build, { approval })).rejects.toThrow();
    return;
  }
  const start = performance.now();
  const first = await host.run(build, { approval });
  const cold = performance.now() - start;
  const then = performance.now();
  const repeat = await host.run(build, { approval });
  log({ cold, repeat: performance.now() - then, bytes: Buffer.byteLength(JSON.stringify(repeat)) });
  expect(first).toMatchObject({
    reused: false,
    mandatoryChecks: 'unchanged',
    output: { kind: 'build', outputs: [{ name: 'inventory', bytes: 16 }] },
  });
  expect(repeat).toEqual({ ...first, reused: true });
  await expect(host.run(build, { approval, permitted: () => false })).rejects.toThrow();
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  expect(
    await runSrijikaCli([
      'provider',
      test.name,
      test.subject,
      '--project',
      root,
      '--json',
      '--apply',
      (await host.preview(test)).planId,
    ]),
  ).toBe(0);
  expect(output.mock.lastCall?.[0]).toContain('"passed":2');
  await writeFile(join(root, 'data/items.txt'), 'Kiwi\n\nApple');
  expect(
    await runSrijikaCli([
      'provider',
      test.name,
      test.subject,
      '--project',
      root,
      '--apply',
      (await host.preview(test)).planId,
    ]),
  ).toBe(1);
  await expect(host.run(build, { approval })).rejects.toThrow();
}, 30000);
it('allows a host-approved read and denies build execution from a read-only session', async () => {
  const host = projectProviders(root);
  for (const query of [context, build]) {
    const plan = await host.preview(query);
    const { client, close } = await connect({
      profile: 'providers',
      providerApproval: plan.planId,
    });
    try {
      const result = await client.callTool({
        name: 'srijika_provider',
        arguments: { ...query, run: true },
      });
      if (!available || query === build) expect(result.isError).toBe(true);
      else expect(JSON.stringify(result.content)).toContain('data/items.txt');
    } finally {
      await close();
    }
  }
}, 30000);

it('binds approvals to one checkout and guards discovery before any read', async () => {
  const first = projectProviders(root);
  const approval = (await first.preview(build)).planId;
  const blocked = projectProviders(join(root, 'missing'), () => false);
  await expect(blocked.list()).rejects.toThrow(/access denied/);
  await expect(blocked.preview(build)).rejects.toThrow(/access denied/);
  await expect(blocked.run(build, { approval })).rejects.toThrow(/access denied/);
  const { client, close } = await connect({ profile: 'providers', providerPermitted: () => false });
  try {
    expect((await client.callTool({ name: 'srijika_provider_list', arguments: {} })).isError).toBe(
      true,
    );
    expect((await client.callTool({ name: 'srijika_provider', arguments: build })).isError).toBe(
      true,
    );
  } finally {
    await close();
  }
  const { cp } = await import('node:fs/promises');
  const other = await realpath(await mkdtemp(join(tmpdir(), 'second-copy-')));
  try {
    await cp(root, other, { recursive: true });
    const second = projectProviders(other);
    expect((await second.preview(build)).planId).not.toBe(approval);
    await expect(second.run(build, { approval })).rejects.toThrow(/approval/);
  } finally {
    await rm(other, { recursive: true, force: true });
  }
});
it('does not export withheld names from build responses', async () => {
  if (!available) return;
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: ['hiddenlabel'] }),
  );
  await writeFile(
    join(root, 'inventory.mjs'),
    "export default ()=>({status:'ok', output:{kind:'build', outputs:[{name:'hiddenlabel',text:'sample'}]}})",
  );
  const host = projectProviders(root);
  await expect(host.run(build, { approval: (await host.preview(build)).planId })).rejects.toThrow(
    /disclosure/,
  );
});
