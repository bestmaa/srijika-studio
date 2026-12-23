import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';
import { workspaceChoice } from '../../packages/developer-engine/src';
import { runSrijikaCli } from '../../packages/cli/src/cli';

const checks = 'srijika_project_checks';
const preview = 'srijika_preview';
const marker = 'srijika.backend.json';
const bindings = 'srijika.bindings.json';
const orders = 'src/features/orders/orders.resource.ts';
const close: Array<() => Promise<void>> = [];
let parent: string, root: string;

beforeEach(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), 'orders-checks-')));
  root = join(parent, 'shop');
});
afterEach(async () => {
  for (const dispose of close.splice(0)) await dispose();
  await rm(parent, { force: true, recursive: true });
});

async function save(file: string, content: string) {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), content);
}

async function open(dir = root) {
  const server = createSrijikaMcpServer({ projectRoot: dir });
  const client = new Client({ name: 'orders', version: '1' });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  close.push(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(host);
  await client.connect(caller);
  const { tools } = await client.listTools();
  for (const name of [checks, preview])
    expect(tools.find((t) => t.name === name)?.annotations).toMatchObject({
      readOnlyHint: true,
      openWorldHint: false,
    });
  async function ask(args: Record<string, unknown>, name = checks) {
    return client.callTool({ name, arguments: args });
  }
  async function result(args: Record<string, unknown>, name = checks) {
    const response = await ask(args, name);
    expect(response.isError, JSON.stringify(response.content)).not.toBe(true);
    const payload = response.structuredContent;
    if (!payload || typeof payload !== 'object' || !('result' in payload))
      throw new Error('Missing result');
    const body = payload.result;
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThanOrEqual(96 * 1024);
    expect(JSON.stringify(body)).not.toContain(parent);
    return body as {
      items: { id: string; file: string; path?: string }[];
      revision: string;
      nextOffset: number | null;
      planId: string;
    };
  }
  return { ask, result };
}

it.each([
  ['typescript', 'src/features/orders/price.ts', 'export const a = 1;', 'export const a$ = 1;'],
  ['go', 'main.go', 'package main', 'const _ = 1'],
  ['rust', 'src/lib.rs', 'pub fn order() {}', 'const _: i32 = 1;'],
  ['python', 'src/features/orders/price.py', 'tax = 1', 'price$ = tax'],
] as const)(
  'checks saved %s sources without a database or resource registry',
  async (target, file, first, rest) => {
    const lines = Array.from({ length: 29 }, (_, i) => rest.replace('$', String(i)));
    const source = [first, target === 'python' ? '# 🍽️' : '// 🍽️', '', ...lines].join('\r\n');
    await save(marker, JSON.stringify(workspaceChoice({ target, mode: 'architecture-only' })));
    await save(file, source);
    const { ask, result } = await open();
    const page = await result({ file });
    const start = source.split('\r\n').slice(0, 30).join('\r\n').length + 2;
    expect(page).toMatchObject({
      target,
      mode: 'architecture-only',
      total: 1,
      blocked: false,
      items: [
        {
          file,
          code: 'backend/line-limit',
          line: 31,
          column: 1,
          start,
          end: start + lines[27]!.length,
        },
      ],
    });
    expect(page.items[0]?.id).toMatch(/^[0-9a-f]{64}$/);
    expect(await result({ target, file })).toEqual(page);
    await save('srijika.rules.json', JSON.stringify({ version: 1, maxMeaningfulLines: 29 }));
    expect(await result({ file })).toMatchObject({
      items: [
        {
          line: 32,
          message:
            'This file exceeds the backend line limit. Extract a private part or field group.',
        },
      ],
    });
    await save('srijika.rules.json', JSON.stringify({ version: 1, maxMeaningfulLines: 30 }));
    expect(await result({ file })).toMatchObject({ total: 0 });
    expect((await ask({ target: target === 'go' ? 'rust' : 'go' })).isError).toBe(true);
    for (const args of [{ kind: 'setup' }, { kind: 'module', module: 'auth' }])
      expect((await ask(args, preview)).isError).toBe(true);
    await save(file, first);
    expect((await ask({ file, revision: page.revision })).isError).toBe(true);
    expect(await result({ file })).toMatchObject({ total: 0 });
  },
);

it.each([
  [
    'typescript',
    'src/shared/access/index.ts',
    'export function staff(){}\nexport function login(){}',
  ],
  ['go', 'src/shared/access/check.go', 'package access\nfunc staff(){}\nfunc login(){}'],
  ['rust', 'src/shared/access/mod.rs', 'pub fn staff(){}\npub fn login(){}'],
] as const)(
  'inspects %s binding values and preserves handwritten code',
  async (target, file, source) => {
    await save(file, source);
    await save(
      orders,
      "export default {id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{read:{policy:'reader'}}};",
    );
    const registry = JSON.stringify(
      {
        version: 1,
        targets: {
          [target]: {
            providers: { authenticate: { file, symbol: 'login' } },
            policies: { reader: { file, symbol: 'missing' } },
          },
        },
      },
      null,
      2,
    ).replaceAll('\n', '\r\n');
    await save(bindings, registry);
    const { result } = await open();
    const start = registry.indexOf('"missing"');
    const before = registry.slice(0, start).split('\r\n');
    const page = await result({ file: bindings });
    expect(page).toMatchObject({
      mode: 'managed',
      target,
      blocked: false,
      items: [
        {
          file: bindings,
          code: 'backend/bindings',
          line: before.length,
          column: before.at(-1)!.length + 1,
          start,
          end: start + 9,
        },
      ],
    });
    await save(bindings, registry.replace('"missing"', '"staff"'));
    expect(await result({ target })).toMatchObject({ total: 0 });
    expect(await readFile(join(root, file), 'utf8')).toBe(source);
  },
);

it('requires an explicit choice for ambiguous native targets and binds paging to that choice', async () => {
  for (const target of ['rust', 'go']) await save('srijika.' + target + '.json', '{"version":1}');
  await save('go.mod', 'module example.org/shop\ngo 1.22\n');
  await save('src/lib.rs', 'pub fn order(){}');
  await save('features/orders/entry.go', 'package orders');
  const file = 'features/billing/entry.go';
  const prefix = 'import /* 🍽️ */ _ ';
  const path = '"example.org/shop/features/orders"';
  const source = 'package billing\r\n' + prefix + path + '\r\n';
  await save(file, source);
  const { ask, result } = await open();
  expect((await ask({})).isError).toBe(true);
  const page = await result({ target: 'go' });
  const start = source.indexOf(path);
  expect(page).toMatchObject({
    target: 'go',
    items: [
      {
        code: 'backend/import',
        file,
        line: 2,
        column: prefix.length + 1,
        start,
        end: start + path.length,
      },
    ],
  });
  expect(await result({ target: 'rust' })).toMatchObject({ target: 'rust', total: 0 });
  expect((await ask({ target: 'rust', revision: page.revision })).isError).toBe(true);
  await save(file, 'package billing');
  const go = await result({ target: 'go' });
  expect(go).toMatchObject({ total: 0 });
  expect((await ask({ target: 'rust', revision: go.revision })).isError).toBe(true);
});

it.skipIf(process.platform === 'win32')(
  'clips large pages by bytes and omits source text and private paths',
  async () => {
    await save(marker, JSON.stringify(workspaceChoice({ mode: 'architecture-only' })));
    const file = 'src/features/' + ('鈴'.repeat(75) + '/').repeat(3) + 'order.ts';
    await save(
      file,
      Array.from({ length: 100 }, (_, i) => "import './private-canary-" + i + "';").join('\n'),
    );
    await save('.env', 'DATABASE_URL=private-canary');
    const { ask, result } = await open();
    const page = await result({ limit: 100 });
    expect(page).toMatchObject({ total: 101, truncated: true, nextOffset: page.items.length });
    expect(page.items.length).toBeLessThan(100);
    expect(JSON.stringify(page)).not.toContain('private-canary');
    const rest = await result({ limit: 100, offset: page.nextOffset, revision: page.revision });
    expect(new Set([...page.items, ...rest.items].map((item) => item.id)).size).toBe(101);
    expect(rest.nextOffset).toBeNull();
    await save('src/password=private-canary.ts', 'export const version=1;');
    expect((await ask({ file: 'src/password=private-canary.ts' })).isError).toBe(true);
    await save('../other.ts', 'export const privateData=1;');
    await symlink(join(parent, 'other.ts'), join(root, 'escape.ts'));
    for (const path of [
      '.env',
      '../other.ts',
      'escape.ts',
      'src//orders.ts',
      '.srijika/generated/source.ts',
    ])
      expect((await ask({ file: path })).isError).toBe(true);
    expect((await ask({})).isError).toBe(true);
  },
);

it.each([
  ['go', 'managed', 'settings.go'],
  ['rust', 'hybrid', 'mod.rs'],
] as const)(
  'restricts %s module previews to the selected API and refuses native setup or stale plans',
  async (target, mode, entry) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect(
        await runSrijikaCli([
          'backend',
          'workspace',
          'create',
          root,
          '--target',
          target,
          '--mode',
          mode,
          '--database',
          'sqlite',
          '--auth',
          'builtin',
          '--apps',
          'admin',
          '--json',
        ]),
      ).toBe(0);
    } finally {
      log.mockRestore();
    }
    const { ask, result } = await open();
    const inputs = { kind: 'module', module: 'settings', app: 'api', target };
    const paths = await readdir(root, { recursive: true });
    const page = await result(inputs, preview);
    expect(page).toMatchObject({ mode, target, driver: 'sqlite' });
    expect(page.items.map((x) => x.path)).toContain(
      'apps/api/src/shared/modules/settings/' + entry,
    );
    expect(JSON.stringify(page)).not.toMatch(/"source"|"sql"/u);
    expect(await result({ app: 'api' })).toMatchObject({ mode, target, blocked: false, total: 0 });
    const setup = await ask({ app: 'api', kind: 'setup' }, preview);
    expect(setup.isError).toBe(true);
    expect(JSON.stringify(setup.content)).toContain('--target ' + target);
    for (const request of [
      { app: 'api', file: 'apps/admin/package.json' },
      { app: 'api', file: 'apps/api/.env' },
      { target },
    ])
      expect((await ask(request)).isError).toBe(true);
    for (const request of [
      { ...inputs, target: 'typescript' },
      { ...inputs, apply: true },
      { ...inputs, ui: 'admin' },
    ])
      expect((await ask(request, preview)).isError).toBe(true);
    expect(await readdir(root, { recursive: true })).toEqual(paths);
    const nested = await open(join(root, 'apps/api'));
    expect((await nested.ask({ target })).isError).toBe(true);
    const path = 'apps/api/' + orders;
    const source = await readFile(join(root, path), 'utf8');
    await save(path, source.replace('note:', 'memo:'));
    const stale = await ask({ ...inputs, expectedPlanId: page.planId }, preview);
    expect(stale.isError).toBe(true);
    expect(JSON.stringify(stale.content)).toContain('Stale plan');
  },
  30000,
);
