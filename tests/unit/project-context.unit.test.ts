import { mkdtemp, readdir, readFile, realpath, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServiceWorkspace } from '../../packages/developer-engine/src';
import { writeSrijikaProject } from '../../packages/project-scaffold/src';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  createSrijikaMcpServer,
  type SrijikaMcpServerOptions,
} from '../../packages/mcp-server/src';
import { serverArguments } from '../../packages/mcp-server/src/profiles';

let parent: string, root: string;
const close: (() => Promise<void>)[] = [];
beforeEach(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), 'context-client-')));
  root = join(parent, 'shop');
});
afterEach(async () => {
  for (const fn of close.splice(0)) await fn();
  await rm(parent, { recursive: true, force: true });
});
async function connect(projectRoot = root, options: SrijikaMcpServerOptions = {}) {
  const server = createSrijikaMcpServer({ projectRoot, ...options });
  const client = new Client({ name: 'shop-tests', version: '1' });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  close.push(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(host);
  await client.connect(caller);
  const { tools } = await client.listTools();
  function call(name: string, args: Record<string, unknown>) {
    return client.callTool({ name, arguments: args });
  }
  async function result(name: string, args: Record<string, unknown>) {
    const response = await call(name, args);
    expect(response.isError, JSON.stringify(response.content)).not.toBe(true);
    const payload = response.structuredContent;
    if (!payload || typeof payload !== 'object' || !('result' in payload))
      throw new Error('Missing structured result');
    return payload.result as Record<string, unknown>;
  }
  return { tools, call, result, list: async () => (await client.listTools()).tools };
}
async function cli(...args: string[]) {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runSrijikaCli([...args, '--json']);
    return JSON.parse(String(output.mock.lastCall?.[0])) as Record<string, unknown>;
  } finally {
    output.mockRestore();
  }
}

it('matches CLI context pages and rejects stale, oversized and unsupported inputs', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const { tools, call, result } = await connect();
  for (const name of ['srijika_context', 'srijika_preview', 'srijika_project_checks']) {
    const tool = tools.find((t) => t.name === name);
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.outputSchema?.properties).toHaveProperty('result');
  }
  const name = 'srijika_context';
  const request = { selector: 'orders', limit: 2, bytes: 2048 };
  const page = await result(name, request);
  expect(page).toEqual(
    await cli('context', 'orders', '--limit', '2', '--bytes', '2048', '--project', root),
  );
  expect(page).toMatchObject({ version: 1, truncated: true, nextOffset: 2 });
  const next = { ...request, revision: page['revision'], offset: 2 };
  expect(await result(name, next)).toMatchObject({ offset: 2 });
  for (const invalid of [{ version: 2 }, { bytes: 100000 }, { apply: true }]) {
    expect((await call(name, { ...request, ...invalid })).isError).toBe(true);
  }
  await writeFile(join(root, 'apps/seller/app/Table.test.ts'), "import './page';");
  expect((await call(name, next)).isError).toBe(true);
  await writeFile(join(root, 'srijika.config.json'), '{}');
  expect((await call(name, request)).isError).toBe(true);
  await rm(join(root, 'srijika.config.json'));
  await rm(join(root, 'srijika.workspace.json'));
  expect((await call(name, request)).isError).toBe(true);
});

it('previews the same module and setup plans as the CLI without opening the database or writing files', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const { call, result } = await connect();
  const paths = await readdir(root, { recursive: true });
  const name = 'srijika_preview';
  const api = join(root, 'apps/api');
  expect((await call(name, { kind: 'setup' })).isError).toBe(true);
  expect((await call(name, { kind: 'setup', app: 'api', apply: true })).isError).toBe(true);
  const setup = await result(name, { kind: 'setup', app: 'api' });
  expect(setup['planId']).toBe((await cli('backend', 'setup', api))['planId']);
  expect(setup).not.toHaveProperty('sql');
  const request = { kind: 'module', module: 'auth', app: 'api', ui: 'seller', limit: 1 };
  const module = await result(name, request);
  const plan = await cli(
    'add',
    'auth',
    '--project',
    root,
    '--app',
    'api',
    '--ui',
    'seller',
    '--dry-run',
  );
  expect(module).toMatchObject({ planId: plan['planId'], driver: 'sqlite', nextOffset: 1 });
  expect(
    await result(name, { ...request, offset: 1, expectedPlanId: plan['planId'] }),
  ).toMatchObject({ offset: 1 });
  expect(JSON.stringify(module)).not.toContain('"source"');
  expect(await readdir(root, { recursive: true })).toEqual(paths);
  const file = join(api, 'src/features/orders/orders.resource.ts');
  await writeFile(file, (await readFile(file, 'utf8')).replace('note:', 'comment:'));
  expect((await call(name, { ...request, expectedPlanId: plan['planId'] })).isError).toBe(true);
  expect(
    (await call(name, { kind: 'setup', app: 'api', expectedPlanId: setup['planId'] })).isError,
  ).toBe(true);
  const checks = await result('srijika_project_checks', {
    app: 'api',
    file: 'apps/api/src/features/orders/orders.resource.ts',
  });
  expect(checks).toMatchObject({ profile: 'all', total: 0 });
});

it('checks the selected React profile and relative source only', async () => {
  await writeSrijikaProject(root, { projectName: 'shop', displayName: 'Shop' });
  const file = 'src/features/home/Home.ui.tsx';
  const target = join(root, file);
  const source = await readFile(target, 'utf8');
  await writeFile(target, source.replace('<header ', '<select /><header '));
  const { tools, result, call } = await connect();
  expect(tools.some((t) => t.name === 'srijika_preview')).toBe(false);
  const name = 'srijika_project_checks';
  expect(await result(name, { profile: 'code', file })).toMatchObject({ total: 0 });
  const visual = await result(name, { profile: 'visual', file });
  expect(visual).toMatchObject({ items: [{ group: 'visual', code: 'SRIJIKA2001', file }] });
  expect(await result(name, {})).toMatchObject({ profile: 'all', items: visual['items'] });
  expect((await call(name, { file: '../outside.ts' })).isError).toBe(true);
  await writeFile(target, source);
  expect(
    (await call(name, { profile: 'visual', file, revision: visual['revision'] })).isError,
  ).toBe(true);
});

it.each(['.mcp.json', '.vscode/mcp.json'])(
  'checks code-first React through the generated %s connection before loading extra tools',
  async (configPath) => {
    await writeSrijikaProject(root, { projectName: 'shop', displayName: 'Shop' });
    const config = JSON.parse(await readFile(join(root, configPath), 'utf8')) as {
      mcpServers?: Record<string, { args: string[] }>;
      servers?: Record<string, { args: string[] }>;
    };
    const args = (config.mcpServers ?? config.servers)!['srijika-project']!.args;
    const options = serverArguments(
      args
        .slice(2)
        .map((argument) =>
          argument === '.' || argument === '${workspaceFolder}' ? root : argument,
        ),
    );
    const { tools, call, result, list } = await connect(root, options);
    const focusedName = 'srijika_project_checks';
    const combinedName = 'srijika_check_code_project';
    const codeProfile = { profile: 'code' };
    const serializedBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');
    expect(tools.some((tool) => tool.name === focusedName)).toBe(true);
    expect(tools.some((tool) => tool.name === combinedName)).toBe(false);
    expect(await result(focusedName, codeProfile)).toMatchObject({ total: 0, blocked: false });

    const file = 'src/features/home/Home.ui.tsx';
    const target = join(root, file);
    const source = await readFile(target, 'utf8');
    await writeFile(
      target,
      source.replace('{props.sparkLabel}', '{props.sparkLabel.toUpperCase()}'),
    );
    const focused = await call(focusedName, codeProfile);
    expect(focused.structuredContent).toMatchObject({ result: { total: 0, blocked: false } });
    expect(await result(focusedName, { profile: 'visual' })).toMatchObject({
      items: [{ group: 'visual', code: 'SRIJIKA2003', file }],
    });
    expect((await call('srijika_load_tools', { group: 'code' })).isError).toBeUndefined();
    const expanded = await list();
    expect(expanded.length).toBeGreaterThan(tools.length);
    expect(serializedBytes(expanded)).toBeGreaterThan(serializedBytes(tools));
    expect(await call(focusedName, codeProfile)).toEqual(focused);
    const combined = await call(combinedName, {});
    expect(combined.isError).toBeUndefined();
    expect(combined.structuredContent).toMatchObject({
      ok: true,
      result: {
        passed: false,
        strictPassed: false,
        diagnostics: [],
        srijikaUi: { diagnostics: [{ code: 'SRIJIKA2003' }] },
        checks: { code: { passed: true, strictPassed: true }, visual: { passed: false } },
      },
    });
    expect(combined.content).toHaveProperty(
      [0, 'text'],
      expect.stringContaining('Code checks: passed. Visual checks: failed.'),
    );
    expect(serializedBytes(focused)).toBeLessThan(serializedBytes(combined));

    const policyFile = join(root, 'srijika.disclosure.json');
    await writeFile(policyFile, JSON.stringify({ version: 1, excludePaths: [file] }));
    const restricted = await result(combinedName, {});
    expect(restricted).toMatchObject({
      passed: false,
      srijikaUi: { diagnostics: [{ fileName: '[withheld]' }] },
    });
    expect(JSON.stringify(restricted)).not.toContain('Home.ui.tsx');
    await writeFile(policyFile, '{"version":1}');

    // Restore the visual expression and introduce a genuine private UI boundary violation.
    await writeFile(target, source);
    const connector = join(root, 'src/features/home/Home.connector.tsx');
    await writeFile(
      connector,
      "import './slots/navigation/Navigation.ui';\n" + (await readFile(connector, 'utf8')),
    );
    expect(await result(focusedName, codeProfile)).toMatchObject({
      items: [{ group: 'code', code: 'SRIJIKA4116', severity: 'error' }],
    });
    expect(await result(combinedName, {})).toMatchObject({
      passed: false,
      strictPassed: false,
      diagnostics: [{ code: 'SRIJIKA4116' }],
      srijikaUi: { diagnostics: [] },
      checks: { code: { passed: false, strictPassed: false }, visual: { passed: true } },
    });
  },
);

it('keeps empty servers compatible and does not widen a nested service root', async () => {
  expect((await connect()).tools).toHaveLength(33);
  await createServiceWorkspace(root, 'sqlite', []);
  const { call } = await connect(join(root, 'apps/api'));
  expect((await call('srijika_context', { selector: 'orders' })).isError).toBe(true);
  expect((await call('srijika_preview', { kind: 'setup' })).isError).toBe(true);
});

it('returns browser diagnostics and projects the same saved graph as the CLI', async () => {
  await mkdir(join(root, 'public/src/features/light'), { recursive: true });
  await writeFile(join(root, 'srijika.browser.json'), '{"version":1}');
  await writeFile(
    join(root, 'public/index.html'),
    '<script type="module" src="./src/main.js"></script>',
  );
  await writeFile(join(root, 'public/src/main.js'), "import './features/light/bulb.js';");
  const file = 'public/src/features/light/bulb.js';
  await writeFile(
    join(root, file),
    Array.from({ length: 29 }, (_, i) => 'export const x' + i + '=1;').join('\n'),
  );
  const { call, result } = await connect();
  expect(await result('srijika_project_checks', { profile: 'code', file })).toMatchObject({
    items: [{ group: 'browser', line: 29, file }],
  });
  expect((await call('srijika_project_checks', { profile: 'visual' })).isError).toBe(true);
  expect(await result('srijika_context', { selector: file })).toEqual(
    await cli('context', file, '--project', root),
  );
});

it('promotes matching menu properties and tests ahead of unrelated shared callers', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const dir = join(root, 'apps/api/src/features/menu');
  await mkdir(dir);
  const put = (file: string, text: string) => writeFile(join(dir, file), text);
  await put(
    'menu.resource.ts',
    "export default {id:'menu',fields:{id:{type:'uuid',primary:true},price_minor:{type:'integer'}},operations:{list:{policy:'reader'}}} as const;",
  );
  await put('rows.ts', "import './menu.resource.js';");
  for (let i = 0; i < 24; i++)
    await put(
      'a' + i + '.ts',
      "import './rows.js'; const label='row.price_minor'; // row.price_minor",
    );
  await put('pricing.ts', "import './rows.js'; const total = row.price_minor * row.hiddenKey;");
  await put('pricing.test.ts', "import './pricing.js'; check(row['price_minor']);");
  const { result, call } = await connect();
  const selector = 'menu/field/price_minor';
  const query = (rank: string, ...args: string[]) =>
    cli('context', selector, '--limit', '5', '--rank', rank, '--project', root, ...args);
  const page = await query('relevance');
  const legacy = await query('distance');
  expect(page).toEqual(await result('srijika_context', { selector, limit: 5 }));
  expect(legacy).toEqual(await result('srijika_context', { selector, limit: 5, rank: 'distance' }));
  expect(page['total']).toEqual(legacy['total']);
  expect(JSON.stringify(legacy['items'])).not.toContain('pricing.ts');
  expect(JSON.stringify(page)).not.toContain('hiddenKey');
  expect(JSON.stringify(page['items'])).toContain('pricing.ts');
  expect(JSON.stringify(page['items'])).toContain('inferred');
  expect(page['tests']).toContain('file/apps/api/src/features/menu/pricing.test.ts');
  const next = await query('relevance', '--offset', '5', '--revision', String(page['revision']));
  expect(JSON.stringify(next['items'])).not.toContain('pricing.test.ts');
  expect((await call('srijika_context', { selector, rank: 'unknown' })).isError).toBe(true);
});

it('budgets the serialized compact page identically over CLI and transport', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  await writeFile(join(root, 'apps/seller/app/मेन्यू.test.ts'), "import './page';");
  const { result, call } = await connect();
  const tool = 'srijika_context';
  const request = { selector: 'orders', compact: true, tokens: 500 };
  const page = await result(tool, request);
  expect(page).toEqual(
    await cli('context', 'orders', '--tokens', '500', '--compact', '--project', root),
  );
  expect(page).toMatchObject({
    compact: true,
    truncated: true,
    target: { id: 'orders' },
    budget: {
      bytesPerToken: 3,
      estimatedTokens: Math.ceil(Buffer.byteLength(JSON.stringify(page)) / 3),
    },
  });
  expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(1500);
  const next = { ...request, revision: page['revision'], offset: page['nextOffset'] };
  expect((await result(tool, next))['offset']).toEqual(page['nextOffset']);
  const smaller = await result(tool, { ...request, bytes: 1024 });
  expect(Buffer.byteLength(JSON.stringify(smaller))).toBeLessThanOrEqual(1024);
  const ref = await result(tool, { ...request, selector: 'file:apps/seller/app/मेन्यू.test.ts' });
  expect(ref['budget']).toMatchObject({
    estimatedTokens: Math.ceil(Buffer.byteLength(JSON.stringify(ref)) / 3),
  });
  for (const tokens of [0, 1, 0.5, 98305])
    expect((await call(tool, { ...request, tokens })).isError).toBe(true);
  const detailed = await result(tool, { selector: 'orders', tokens: 500 });
  expect(detailed['budget']).toMatchObject({
    estimatedTokens: Math.ceil(Buffer.byteLength(JSON.stringify(detailed)) / 3),
  });
  expect(Buffer.byteLength(JSON.stringify(detailed))).toBeLessThanOrEqual(1500);
  await writeFile(join(root, 'apps/seller/app/other.ts'), 'export {}');
  expect((await call(tool, next)).isError).toBe(true);
});

it('exposes inspection counters separately from graph JSON and supports a clean scan', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    for (const cache of ['off', 'clear']) {
      await expect(
        cli('context', 'orders', '--project', root, '--cache', cache, '--delta', 'new'),
      ).rejects.toThrow(/Remove --delta/);
    }
    const cold = await cli('context', 'orders', '--project', root, '--stats', '--cache', 'off');
    expect(JSON.parse(String(stderr.mock.lastCall?.[0]))).toMatchObject({ mode: 'off', reused: 0 });
    const first = await cli('context', 'orders', '--project', root, '--stats');
    const warm = await cli('context', 'orders', '--project', root, '--stats');
    expect(first).toEqual(cold);
    expect(warm).toEqual(cold);
    expect(
      (JSON.parse(String(stderr.mock.lastCall?.[0])) as { reused: number }).reused,
    ).toBeGreaterThan(0);
    await expect(cli('context', 'orders', '--project', root, '--cache', 'guess')).rejects.toThrow(
      'cache',
    );
  } finally {
    stderr.mockRestore();
  }
});

it('returns the same bounded evidence, compact rows and receipts over CLI and MCP', async () => {
  vi.stubEnv('XDG_CACHE_HOME', parent);
  try {
    await createServiceWorkspace(root, 'sqlite', []);
    const file = join(root, 'apps/api/src/features/orders/rows.ts');
    await writeFile(file, "import './orders.resource.js';\r\nconst label = row.note;");
    const { call, result } = await connect();
    const tool = 'srijika_context';
    const selector = 'orders/field/note';
    const request = {
      selector,
      compactV2: true,
      budget: 'auto',
      evidence: true,
      delta: 'new',
      limit: 2,
    };
    const page = await result(tool, request);
    expect(page).toEqual(
      await cli(
        'context',
        selector,
        '--compact-v2',
        '--budget',
        'auto',
        '--evidence',
        '--delta',
        'new',
        '--limit',
        '2',
        '--project',
        root,
      ),
    );
    expect(page).toMatchObject({
      version: 2,
      compact: true,
      nextOffset: 2,
      delta: { status: 'fresh' },
    });
    expect(JSON.stringify(page)).toContain('const label = row.note;');
    expect(JSON.stringify(await result(tool, { selector, compactV2: true }))).not.toContain(
      'const label',
    );
    const delta = (page['delta'] as { receipt: string }).receipt;
    expect(await result(tool, { ...request, delta })).toMatchObject({
      items: [],
      delta: { status: 'unchanged' },
      nextOffset: 2,
    });
    const next = { ...request, offset: 2, revision: page['revision'], delta };
    expect(await result(tool, next)).toMatchObject({ offset: 2, delta: { status: 'fresh' } });
    for (const invalid of [
      { budget: 'tall' },
      { delta: '../file' },
      { compactV2: 'yes' },
      { evidence: 'file' },
      { selector: 'orders' },
    ])
      expect((await call(tool, { ...request, ...invalid })).isError).toBe(true);
    await writeFile(file, "import './orders.resource.js';\n\nconst label = row.note;");
    expect((await call(tool, next)).isError).toBe(true);
    expect(await result(tool, { ...request, delta })).toMatchObject({
      delta: { status: 'changed', edited: [0] },
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('presents the same read-only task and continuation through both clients', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const { call, result } = await connect();
  const request = { selector: 'orders', tokens: 256 };
  const first = await result('srijika_task', request);
  expect(first).toEqual(await cli('task', 'orders', '--project', root, '--tokens', '256'));
  expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThanOrEqual(768);
  expect(first['nextOffset']).toBeGreaterThan(0);
  const more = { ...request, offset: first['nextOffset'], revision: first['revision'] };
  expect((await result('srijika_task', more))['offset']).toEqual(first['nextOffset']);
  expect((await call('srijika_task', { ...request, memory: true })).isError).toBe(true);
  await writeFile(join(root, 'apps/seller/app/Additional.test.ts'), "import './page';");
  expect((await call('srijika_task', more)).isError).toBe(true);
});

it('packs the same automatic task facts, excerpts and recovery pages through CLI and MCP', async () => {
  await createServiceWorkspace(root, 'sqlite', []);
  const orders = 'apps/api/src/features/orders';
  const target = 'orders/field/note';
  const tool = 'srijika_task';
  await writeFile(
    join(root, orders, 'rows.ts'),
    "import type source from './orders.resource.js';\nexport type Orders = typeof source;\n" +
      'export const label = (row: { note: string }) => row.note;\n',
  );
  await writeFile(
    join(root, orders, 'view.js'),
    "import { label } from './rows.js';\nexport const view = label;\n",
  );
  await writeFile(join(root, orders, 'view.test.mjs'), "import './view.js';\n");
  const { call, result } = await connect();
  const request = { selector: target, profile: 'auto', tokens: 4096 };
  const args = ['task', target, '--project', root, '--profile', 'auto', '--tokens', '4096'];
  const all = await result(tool, request);
  expect(all).toEqual(await cli(...args));
  expect(all).toMatchObject({ version: 2, verification: 'selected', nextOffset: null });
  for (const name of ['rows.ts', 'view.js', 'view.test.mjs'])
    expect(JSON.stringify(all)).toContain(orders + '/' + name);
  expect(JSON.stringify(all)).not.toContain('=> row.note;');
  const automatic = await result(tool, { selector: target, profile: 'auto' });
  expect(automatic).toEqual(await cli('task', target, '--project', root, '--profile', 'auto'));
  const excerpts = await result(tool, { ...request, evidence: true });
  expect(excerpts).toEqual(await cli(...args, '--evidence'));
  expect(JSON.stringify(excerpts)).toContain('=> row.note;');
  expect(excerpts['revision']).not.toEqual(all['revision']);

  const first = await result(tool, { ...request, limit: 1 });
  expect(first).toMatchObject({ revision: all['revision'], nextOffset: 1 });
  const more = { ...request, offset: 1, revision: first['revision'] };
  expect(await result(tool, more)).toEqual(
    await cli(...args, '--offset', '1', '--revision', String(first['revision'])),
  );
  expect((await call(tool, { selector: target, limit: 1 })).isError).toBe(true);
  expect((await call(tool, { ...more, evidence: true })).isError).toBe(true);
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: [orders + '/view.js'], excerpts: false }),
  );
  expect((await call(tool, more)).isError).toBe(true);
  const filtered = await result(tool, { ...request, evidence: true });
  expect(filtered).toEqual(await cli(...args, '--evidence'));
  expect(filtered).toMatchObject({ verification: 'full-suite' });
  expect(JSON.stringify(filtered)).not.toContain('view.js');
  expect(JSON.stringify(filtered)).not.toContain('=> row.note;');
});

it('keeps a full verification gate when private dependencies are hidden', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const project = join(root, 'apps/api/src');
  await writeFile(join(project, 'view.ts'), 'export const view = 1;');
  await writeFile(join(project, 'view.test.ts'), "import './view';");
  await writeFile(join(project, 'credentials.ts'), 'fetch(url)');
  const { result } = await connect();
  const selector = 'apps/api/src/view.ts';
  const page = await result('srijika_task', { selector });
  expect(page).toMatchObject({ verification: 'full-suite' });
  expect(JSON.stringify(page)).not.toContain('credentials.ts');
  expect(page).toEqual(await cli('task', selector, '--project', root));
});

it('requires a target for a multi-runtime API and selects the same Go implementation', async () => {
  const project = join(process.cwd(), 'examples/native-gateways');
  const selector = 'src/features/orders/operations/quote/quote.go';
  const { result } = await connect(project);
  await expect(cli('task', selector, '--project', project)).rejects.toThrow(/target/);
  expect(await result('srijika_task', { selector, target: 'go' })).toEqual(
    await cli('task', selector, '--target', 'go', '--project', project),
  );
});

it('matches compact expansion, quality reports and exact retry diagnostics across clients', async () => {
  await createServiceWorkspace(root, 'sqlite', []);
  const base = 'apps/api/src/features/orders/';
  const save = (name: string, source: string) => writeFile(join(root, base, name), source);
  await save('entry.ts', "import './right';\nimport './left';\n");
  await save('left.ts', "import './leaf';\n");
  await save('right.ts', "import './leaf';\n");
  await save('leaf.ts', 'export const id = 1;\n');
  const { call, result } = await connect();
  const name = 'srijika_context';
  const selector = 'file:entry.ts';
  const args = ['context', selector, '--project', root];
  const query = { selector, compactV2: true, limit: 2 };
  const first = await result(name, query);
  expect(first).toEqual(await cli(...args, '--compact-v2', '--limit', '2'));
  const revision = String(first['revision']);
  const second = await result(name, { ...query, revision, offset: 2 });
  const expand = 'file/' + base + 'leaf.ts';
  const path = await result(name, { selector, revision, expand });
  expect(path).toEqual(await cli(...args, '--expand', expand, '--revision', revision));
  const full = await result(name, { selector });
  expect(JSON.stringify(path)).not.toContain('right.ts');
  const quality = await result(name, { ...query, quality: true });
  expect(quality).toEqual(await cli(...args, '--compact-v2', '--limit', '2', '--quality'));
  expect(quality['quality']).toMatchObject({
    analysis: 'complete',
    coverage: { included: 2, reachable: 3 },
    omitted: { before: 0, after: 1, budget: 0 },
    next: [base + 'leaf.ts'],
  });
  const error = await call(name, { ...query, tokens: 1 });
  const message = (error.content as { text: string }[])[0]!.text;
  expect(message).toMatch(/Increase --tokens.*estimated tokens.*UTF-8 bytes.*Recommended --tokens/);
  await expect(cli(...args, '--compact-v2', '--limit', '2', '--tokens', '1')).rejects.toThrow(
    message,
  );
  const size = (page: unknown) => Buffer.byteLength(JSON.stringify(page));
  expect([first, second, path, full, quality].map(size)).toEqual([457, 391, 653, 1578, 669]);
  expect(message).toContain('Minimum 151 estimated tokens, 451 UTF-8 bytes.');
  expect((await result(name, { ...query, tokens: 151 }))['items']).toHaveLength(1);
  expect((await call(name, { ...query, tokens: 150 })).isError).toBe(true);
  for (const invalid of [
    { expand },
    { expand, revision, session: 'a' },
    { expand, revision, quality: true },
    { expand, revision, delta: 'new' },
    { quality: 'true' },
    { expand: '', revision },
  ])
    expect((await call(name, { selector, ...invalid })).isError).toBe(true);
  await expect(cli(...args, '--expand', expand)).rejects.toThrow('revision');
  await expect(cli(...args, '--quality=1')).rejects.toThrow('does not accept');
  await save('leaf.ts', 'export const id = 2;\n');
  expect((await call(name, { selector, expand, revision })).isError).toBe(true);
  await expect(cli(...args, '--expand', expand, '--revision', revision)).rejects.toThrow('Stale');
});
it('opens independent context layers from saved pages with exact CLI and server costs', async () => {
  await createServiceWorkspace(root, 'sqlite', []);
  const base = 'apps/api/src/features/orders/';
  const save = (name: string, source: string) => writeFile(join(root, base, name), source);
  await save('entry.ts', "import './right';\nimport './left';\n");
  await save('left.ts', "import './leaf';\n");
  await save('right.ts', "import './leaf';\n");
  await save('leaf.ts', "import './other';\n");
  await save('other.ts', "export const word = 'नमस्ते';\n");
  const { result, call } = await connect();
  const name = 'srijika_context';
  const selector = 'file:entry.ts';
  const args = ['context', selector, '--project', root];
  const first = await cli(...args, '--compact-v2', '--limit', '2');
  const firstLayer = await cli(...args, '--layer', '1', '--limit', '2');
  expect(JSON.stringify(firstLayer)).toBe(JSON.stringify(first));
  expect(await result(name, { selector, layer: 1, limit: 2 })).toEqual(first);
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  expect(await cli(...args, '--layer', '1', '--estimate', '--limit', '2')).toMatchObject({
    layer: 1,
    bytes: size(first),
    estimatedTokens: Math.ceil(size(first) / 3),
  });
  const revision = String(first['revision']);
  const second = await cli(...args, '--layer', '1', '--offset', '2', '--revision', revision);
  const expand = 'file/' + base + 'leaf.ts';
  const query = ['expand', expand, '--project', root];
  const source = ['--from', selector, '--revision', revision];
  const page = ['--page', 'page.json'];
  await writeFile(join(parent, 'page.json'), JSON.stringify(second) + '\n');
  vi.spyOn(process, 'cwd').mockReturnValue(parent);
  try {
    for (const layer of [2, 3, 4]) {
      const request = { selector, revision, expand, layer };
      const opts = [...query, '--layer', String(layer)];
      const data = await cli(...opts, ...source);
      expect(await cli(...opts, ...page)).toEqual(data);
      const input = Readable.from([Buffer.from(JSON.stringify(second) + '\n')]);
      const stdin = vi
        .spyOn(process, 'stdin', 'get')
        .mockReturnValue(input as typeof process.stdin);
      try {
        expect(await cli(...opts, '--page', '-')).toEqual(data);
      } finally {
        stdin.mockRestore();
      }
      expect(await result(name, request)).toEqual(data);
      const cost = await cli(...opts, ...source, '--estimate');
      const tokens = Math.ceil(size(data) / 3);
      expect(cost).toEqual({
        layer,
        bytes: size(data),
        estimatedTokens: tokens,
        bytesPerToken: 3,
        fits: true,
      });
      expect(await result(name, { ...request, estimate: true })).toEqual(cost);
      expect(await cli(...opts, ...source, '--tokens', String(tokens))).toEqual(data);
      await expect(cli(...opts, ...source, '--tokens', String(tokens - 1))).rejects.toThrow(
        'Minimum ' + tokens,
      );
      expect((await call(name, { ...request, tokens: tokens - 1 })).isError).toBe(true);
      if (layer === 2) {
        expect(data['hops']).toHaveLength(2);
        expect(JSON.stringify(data)).toContain('ownership');
        expect(data).not.toHaveProperty('evidence');
      } else if (layer === 3) {
        expect(JSON.stringify(data)).toContain('excerpt');
        expect(data).not.toHaveProperty('hops');
      } else {
        expect(JSON.stringify(data)).toContain('other.ts');
        expect(data).not.toHaveProperty('hops');
        expect(data).not.toHaveProperty('evidence');
      }
    }
    await expect(cli(...query, ...page, '--layer', '2', ...source)).rejects.toThrow('supplies');
    await expect(cli(...query, '--layer', '2')).rejects.toThrow('Supply');
    await expect(cli(...query, ...source, '--layer', '2', '--layer', '4')).rejects.toThrow(
      'Duplicate',
    );
    await expect(cli(...query, ...source, '--layer', '2', '--deep-depth', '1')).rejects.toThrow(
      'layer',
    );
    await expect(cli(...args, '--estimate')).rejects.toThrow('layer');
    await writeFile(join(parent, 'page.json'), JSON.stringify(first));
    await expect(cli(...query, ...page, '--layer', '2')).rejects.toThrow('valid Compact');
    await writeFile(join(parent, 'page.json'), '{"version":2,"items":[{}]}');
    await expect(cli(...query, ...page, '--layer', '2')).rejects.toThrow('valid Compact');
    await save('leaf.ts', 'export const changed=true;');
    await expect(cli(...query, ...source, '--layer', '3', '--estimate')).rejects.toThrow('Stale');
    expect((await call(name, { selector, revision, expand, layer: 4 })).isError).toBe(true);
  } finally {
    vi.restoreAllMocks();
  }
}, 30000);
it('filters nested policy before resolving origins, listing tuples or reusing offsets', async () => {
  await createServiceWorkspace(root, 'sqlite', []);
  const dir = 'apps/api/src/features/orders';
  const file = (path: string) => join(root, dir, path);
  for (const branch of ['open', 'hidden']) {
    await mkdir(file(branch));
    await writeFile(file(branch + '/index.ts'), "import '../leaf';\n");
  }
  await writeFile(file('entry.ts'), "import './open/index';\nimport './hidden/index';\n");
  await writeFile(file('leaf.ts'), 'export const value=1;\n');
  const args = ['context', 'file:entry.ts', '--project', root];
  const before = await cli(...args, '--layer', '1');
  await writeFile(
    file('srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: ['hidden'] }),
  );
  const visible = await cli(...args, '--layer', '1');
  const revision = String(visible['revision']);
  expect(visible).toMatchObject({ total: 2 });
  expect(revision).not.toBe(before['revision']);
  expect(JSON.stringify(visible)).not.toContain('hidden/');
  expect(visible).toEqual(await cli(...args, '--compact-v2'));
  const item = 'file/' + dir + '/leaf.ts';
  const query = [
    'expand',
    item,
    '--project',
    root,
    '--from',
    'file:index.ts',
    '--layer',
    '2',
    '--revision',
    revision,
  ];
  const relationship = await cli(...query);
  expect(JSON.stringify(relationship)).not.toContain('hidden/');
  const { result } = await connect();
  expect(
    await result('srijika_context', {
      selector: 'file:index.ts',
      expand: item,
      revision,
      layer: 2,
    }),
  ).toEqual(relationship);
  const deep = [
    'expand',
    item,
    '--project',
    root,
    '--from',
    'file:entry.ts',
    '--layer',
    '4',
    '--revision',
  ];
  await expect(cli(...deep, String(before['revision']))).rejects.toThrow('Stale');
  const neighbors = await cli(...deep, revision);
  expect(neighbors).toMatchObject({ restricted: true });
  expect(JSON.stringify(neighbors)).not.toContain('hidden/');
  await rm(file('srijika.disclosure.json'));
  await expect(cli(...query)).rejects.toThrow('Stale');
}, 30000);

it('measures a multibyte dependency page at the exact byte boundary', async () => {
  await createServiceWorkspace(root, 'sqlite', []);
  const base = 'apps/api/src/features/orders/';
  const save = async (file: string, source: string) => writeFile(join(root, base, file), source);
  await save('entry.ts', "import './catalog';\n");
  let imports = '';
  for (let i = 0; i < 6; i++) {
    const id = 'सूची' + i;
    imports += "import './" + id + "';\n";
    await save(id + '.ts', 'export const item=' + i + ';');
  }
  await save('catalog.ts', imports);
  const page = await cli('context', 'file:entry.ts', '--project', root, '--layer', '1');
  const args = [
    'expand',
    'file/' + base + 'catalog.ts',
    '--from',
    'file:entry.ts',
    '--project',
    root,
    '--revision',
    String(page['revision']),
    '--layer',
    '4',
  ];
  const data = await cli(...args);
  const bytes = Buffer.byteLength(JSON.stringify(data));
  expect(bytes).toBeGreaterThan(1024);
  expect(bytes).toBeGreaterThan(JSON.stringify(data).length);
  expect(await cli(...args, '--bytes', String(bytes))).toEqual(data);
  expect(await cli(...args, '--estimate', '--bytes', String(bytes - 1))).toMatchObject({
    bytes,
    fits: false,
  });
  await expect(cli(...args, '--bytes', String(bytes - 1))).rejects.toThrow('Increase --bytes');
  await expect(cli(...args, '--bytes', '1024', '--tokens', '50')).rejects.toThrow(
    'Increase --tokens and --bytes',
  );
  expect(await cli(...args, '--limit', '1')).toMatchObject({ nextOffset: 1 });
}, 30000);
it('applies both endpoint policies to the reason on a cross-project connection', async () => {
  const { visibleContext } =
    await import('../../packages/developer-engine/src/backend/context-visibility');
  const file = 'src/entry.ts';
  const child = 'service/src/catalog.ts';
  await mkdir(join(root, 'service'), { recursive: true });
  await writeFile(
    join(root, 'service/srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: ['excluded explanation'] }),
  );
  const location = { file, line: 1, column: 1 };
  const nodes = [file, child].map((name) => ({
    id: 'file/' + name,
    label: name,
    kind: 'logic' as const,
    location: { ...location, file: name },
  }));
  const edges = [
    { from: 'file/' + file, to: 'file/' + child, reason: 'excluded explanation', location },
  ];
  const view = await visibleContext(root, { nodes, edges, revision: 'f'.repeat(64) });
  expect(view.graph.nodes).toHaveLength(2);
  expect(view.graph.edges).toEqual([]);
  expect(view.restricted).toBe(true);
});

it('uses the same compact answer across a live CLI and multiple inspection clients', async () => {
  const { startLiveInspection, readLiveContext, contextAcknowledgement, stopLiveInspection } =
    await import('../../packages/developer-engine/src');
  vi.stubEnv('XDG_CACHE_HOME', parent);
  try {
    await mkdir(root);
    const file = (name: string) => join(root, name);
    await writeFile(file('srijika.config.json'), '{}');
    await writeFile(file('menu.ts'), "import './price';");
    await writeFile(file('price.ts'), 'export const price = 1;');
    const [a, b] = await Promise.all([connect(), connect()]);
    const selector = 'file:menu.ts';
    const options = { selector, live: true };
    const service = await startLiveInspection(root);
    try {
      await expect(startLiveInspection(root)).rejects.toThrow('already running');
      const [first, second, terminal] = await Promise.all([
        a.result('srijika_context', options),
        b.result('srijika_context', options),
        cli('live', 'read', selector, '--project', root),
      ]);
      expect(first).toEqual(second);
      expect(terminal).toEqual(
        await cli('context', selector, '--compact-v2', '--cache', 'off', '--project', root),
      );
      expect(terminal).toEqual(first);
      const current = await readLiveContext(root, { selector }, { required: true });
      if ('session' in current) throw new Error('Expected the first page.');
      const ack = contextAcknowledgement(current);
      expect(await a.result('srijika_context', { ...options, ack })).toEqual({
        session: 'unchanged',
        base: ack,
      });
      expect((await a.call('srijika_context', { ...options, evidence: true })).isError).toBe(true);
      await writeFile(
        file('srijika.disclosure.json'),
        JSON.stringify({ version: 1, excludePaths: ['price.ts'] }),
      );
      const updated = await b.result('srijika_context', { ...options, ack });
      expect(updated['revision']).not.toEqual(first['revision']);
      expect(JSON.stringify(updated)).not.toContain('price.ts');
      await expect(
        readLiveContext(root, { selector, revision: current.revision }),
      ).rejects.toThrow();
      await stopLiveInspection(root);
      await service.stopped;
      await expect(readLiveContext(root, { selector }, { required: true })).rejects.toThrow(
        'No live session',
      );
      expect(await readLiveContext(root, { selector })).toEqual(updated);
    } finally {
      await service.stop();
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it('keeps focused goal results equivalent on the command line and read-only connection', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const { call, result } = await connect(root, { profile: 'context' });
  const goal = 'edit order status';
  const remote = await result('srijika_focus', { goal, tokens: 600 });
  expect(remote).toEqual(await cli('focus', goal, '--project', root, '--tokens', '600'));
  expect(JSON.stringify(remote)).toContain('orders');
  expect(Buffer.byteLength(JSON.stringify(remote))).toBeLessThanOrEqual(1800);
  expect((await call('srijika_focus', { goal, tokens: 100, write: true })).isError).toBe(true);
});

it('scopes product diagnostics to the checked project, applies nested disclosure and expires old pages', async () => {
  await writeSrijikaProject(root, { projectName: 'shop', displayName: 'Shop' });
  const name = 'srijika_project_checks';
  const marker = join(root, 'srijika.rules.json');
  const policy = {
    version: 2,
    profile: 'custom',
    ownersRoot: 'src/features',
    maxMeaningfulLines: 1,
    tests: false,
  };
  const file = 'src/features/home/Home.ui.tsx';
  const { result, call } = await connect();
  await writeFile(marker, JSON.stringify(policy));
  const first = await result(name, { profile: 'code', file });
  expect(first).toMatchObject({
    items: [
      {
        group: 'product',
        file,
        code: 'product/line-limit',
        line: 3,
        message: 'File exceeds 1 meaningful line. Extract a smaller module inside this owner.',
      },
    ],
  });
  expect(await result(name, { profile: 'visual', file })).toMatchObject({ total: 0 });
  await writeFile(
    join(root, 'src/features/srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: ['home'] }),
  );
  expect((await call(name, { profile: 'code', file, revision: first['revision'] })).isError).toBe(
    true,
  );
  const masked = await result(name, { profile: 'code', file });
  expect(masked).toMatchObject({ items: [{ group: 'product', file: '[withheld]' }] });
  expect(JSON.stringify(masked)).not.toContain('Extract a smaller module');
  await writeFile(marker, '{}');
  expect(await result(name, { profile: 'code', file })).toMatchObject({
    blocked: true,
    items: [{ group: 'product', file: 'srijika.rules.json', code: 'product/config' }],
  });
  await rm(marker);
  expect(await result(name, { profile: 'code', file })).toMatchObject({ blocked: false, total: 0 });
});

it('keeps service policy findings inside the selected API even when backend configuration fails', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const file = 'apps/api/src/features/orders/orders.resource.ts';
  const marker = join(root, 'apps/api/srijika.rules.json');
  const { result, call } = await connect();
  const name = 'srijika_project_checks';
  await writeFile(
    marker,
    JSON.stringify({ version: 2, profile: 'api', maxMeaningfulLines: 1, tests: false }),
  );
  const response = await result(name, { app: 'api', file });
  expect(response['items']).toContainEqual(
    expect.objectContaining({ group: 'product', code: 'product/line-limit', file }),
  );
  await writeFile(marker, '{}');
  expect(await result(name, { app: 'api', file })).toMatchObject({
    blocked: true,
    items: [{ group: 'product', code: 'product/config', file: 'apps/api/srijika.rules.json' }],
  });
  expect((await call(name, { app: 'api', file: 'apps/seller/package.json' })).isError).toBe(true);
});
