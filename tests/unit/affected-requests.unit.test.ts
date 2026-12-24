import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  type AffectedTestPlan,
  initializeBackend,
  loadProjectImpact,
  planAffectedTests,
} from '../../packages/developer-engine/src';

let root: string;
const save = (path: string, text: string) => writeFile(join(root, 'src', path), text);

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'local-requests-')));
  await initializeBackend(root, 'sqlite');
  await save('read.mjs', "app.get('/items', read);");
  await save('write.mjs', "app.post('/items', write);");
  await save('status.mjs', "app.get('/status', status);");
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('keeps correlated call sites, request IDs and source evidence as helpers change', async () => {
  const helper = `const port = 3100;
function request(path, method = 'GET') {
  return fetch('http://localhost:' + port + path, {method});
}
request('/status?key=private');
request('/items', 'POST');
fetch('https://[::1]:3222/items');`;
  await save('client.mjs', helper);
  await save('items.test.mjs', "import './client.mjs';");
  const { graph } = await loadProjectImpact(root);
  const first = 'request/src/client.mjs#1';
  const edges = graph.edges.filter((e) => e.from === first);
  expect(edges.map((e) => e.to).sort()).toEqual([
    'route/src/status.mjs#1',
    'route/src/write.mjs#1',
  ]);
  for (const edge of edges)
    expect(edge.location).toMatchObject({ file: 'src/client.mjs', line: 3, column: 10 });
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from: 'request/src/client.mjs#2',
      to: 'route/src/read.mjs#1',
    }),
  );
  expect(JSON.stringify(graph)).not.toMatch(/private|localhost|\[::1\]|http:/);
  expect(planAffectedTests(graph, ['src/status.mjs', 'src/write.mjs']).mode).toBe('selected');

  await save('client.mjs', helper.replace("'/items', 'POST'", "'/items', readMethod()"));
  await writeFile(
    join(root, 'srijika.connections.json'),
    JSON.stringify({
      version: 1,
      nodes: [],
      edges: [
        {
          from: first,
          to: 'route/src/write.mjs#1',
          file: 'src/client.mjs',
          line: 3,
          reason: 'May write items',
        },
      ],
    }),
  );
  const changed = planAffectedTests((await loadProjectImpact(root)).graph, ['src/read.mjs']);
  expect(changed.mode).toBe('fallback');
  expect(changed.warnings.join()).toContain('src/client.mjs:3:10 (Unresolved request)');
});

it('requires full verification for any unproven value, escape or exceeded bound', async () => {
  const helper = "const send = (path, method) => fetch('http://localhost:3000' + path, {method});";
  const call = "send('/items', 'GET');";
  const server = "import {createServer} from 'node:http'; const server = createServer();";
  for (const source of [
    "fetch('http://127.0.0.1:' + process.env.PORT + '/items');",
    "fetch('http://127.0.0.1:' + settings.port + '/items');",
    "fetch('http://127.0.0.1:65536/items');",
    "fetch('http://localhost.example:4000/items');",
    "fetch('http://localhost:4000@other.example/items');",
    "fetch('http://localhost:3000/../items');",
    "fetch('http://localhost:3000/items' + suffix);",
    "globalThis.fetch = proxy; fetch('http://localhost:3000/items');",
    "globalThis['fetch'] = proxy; fetch('http://localhost:3000/items');",
    server +
      "const start = () => server.listen(0); start().address = custom; fetch('http://localhost:' + server.address().port + '/items');",
    server +
      "const stop = () => server.close(); stop().address = custom; fetch('http://localhost:' + server.address().port + '/items');",
    "const fetch = wrap; fetch('http://localhost:3000/items');",
    "client.fetch('http://localhost:3000/items');",
    "const port = 3000; fetch('http://localhost:' + port + '/' + port);",
    "const port = 3000; fetch('http://localhost:' + port + '0/items');",
    "fetch('/items', {method: flag ? 'GET' : unknown});",
    "fetch('/items', {method: 'POST', ...options});",
    "fetch('/items', {__proto__: options});",
    "fetch('/items', {method: flag ? 'GET' : 'DELETE'});",
    "let port = 3000; fetch('http://localhost:' + port + '/items');",
    "const port = 3000; function f(port){fetch('http://localhost:' + port + '/items')}",
    server +
      "const addr = server.address(); addr.port = other; fetch('http://localhost:' + addr.port + '/items');",
    server +
      "server.address = custom; fetch('http://localhost:' + server.address().port + '/items');",
    helper + call + "send('/items', unknown);",
    helper + call + "send(other, 'POST');",
    helper + call + 'register(send);',
    helper + call + 'export { send };',
    helper + call.repeat(17),
    helper + call + 'send(...params);',
    helper + call + 'const proxy = send;',
    'export ' + helper + call,
    server +
      "const other = server; other.address = custom; fetch('http://localhost:' + server.address().port + '/items');",
    'function send(path, method) { method = other; return fetch(path, {method}); }' + call,
  ]) {
    await save('probe.test.mjs', source);
    const { graph } = await loadProjectImpact(root);
    const plan = planAffectedTests(graph, ['src/probe.test.mjs']);
    expect(plan.mode, source).toBe('fallback');
    expect(plan.warnings.join(), source).toContain('Unresolved request');
  }
});

const service = `import {createServer} from 'node:http';
import assert from 'node:assert/strict';
export async function check() {
  const server = createServer((req, res) => res.end(req.method + ' ' + req.url));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    const base = \`http://127.0.0.1:\${address.port}\`;
    const send = (path, method) => fetch(base + path, {method});
    for (const write of [true, false]) {
      const result = await send('/items', write ? 'POST' : 'GET');
      assert.equal(await result.text(), write ? 'POST /items' : 'GET /items');
    }
  } finally { server.close(); }
}`;

async function run(selector: string) {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const start = performance.now();
    const code = await runSrijikaCli([
      'affected-tests',
      '--project',
      root,
      '--json',
      '--runner',
      'node',
      selector,
    ]);
    const result = JSON.parse(String(output.mock.lastCall?.[0])) as AffectedTestPlan & {
      execution: unknown;
    };
    return { ...result, code, ms: Math.round(performance.now() - start) };
  } finally {
    output.mockRestore();
  }
}

it('compares selected and full runs against a loopback service before and after a helper edit', async () => {
  await save('helper.mjs', service);
  await save(
    'probe.test.mjs',
    "import test from 'node:test'; import {check} from './helper.mjs'; test('requests', check);",
  );
  await save(
    'status.test.mjs',
    `import test from 'node:test';
import {createServer} from 'node:http';
test('status', async () => {
  const server = createServer((req, res) => res.end('ok'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    await fetch('http://127.0.0.1:' + port + '/status');
  } finally { server.close(); }
});`,
  );
  await save('other.test.mjs', "import test from 'node:test'; test('other', () => {});");

  for (const selector of ['status', 'read', 'write', 'helper', 'suffix', 'external', 'overlap']) {
    if (selector === 'helper')
      await save(
        'helper.mjs',
        service.replace("write ? 'POST' : 'GET'", "!write ? 'GET' : 'POST'"),
      );
    if (selector === 'suffix')
      await save(
        'helper.mjs',
        service.replace("'/items', write", "'/items' + (write ? '' : String()), write"),
      );
    if (selector === 'external')
      await save(
        'helper.mjs',
        service.replace('base + path', "base ? base + path : 'https://example.invalid/items'"),
      );
    if (selector === 'overlap') {
      await save('helper.mjs', service);
      await save('another.mjs', "app.post('/items', second);");
    }
    const fallback = ['suffix', 'external', 'overlap'].includes(selector);
    const selected = await run('src/' + (fallback ? 'status' : selector) + '.mjs');
    const full = await run('--all');
    expect(full, selector).toMatchObject({
      mode: 'all',
      code: 0,
      execution: { success: true, passed: 3 },
    });
    if (fallback) {
      expect(selected, selector).toMatchObject({ mode: 'fallback', code: 1, execution: null });
      expect(selected.warnings.join()).toContain(
        selector === 'overlap' ? 'Ambiguous route' : 'Unresolved request',
      );
    } else {
      expect(selected, selector).toMatchObject({
        mode: 'selected',
        code: 0,
        execution: { success: true, passed: 1 },
      });
      expect(selected.tests.map((t) => t.file)).toEqual([
        selector === 'status' ? 'src/status.test.mjs' : 'src/probe.test.mjs',
      ]);
    }
    if (process.env['SRIJIKA_REQUEST_BENCHMARK'])
      console.info(selector, selected.mode, selected.ms, full.ms);
  }
}, 30000);
