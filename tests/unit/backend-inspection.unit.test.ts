import {
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, onTestFinished } from 'vitest';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';
import { workspaceChoice, createConfiguredWorkspace } from '../../packages/developer-engine/src';

const operation = 'orders/operation/quote',
  field = 'orders/field/shipping_cents';
const base = 'src/features/orders/operations/quote/';
const inspect = 'srijika_backend_inspect';
const fixture = new URL('../../examples/native-gateways/', import.meta.url);
const secret = 'fixture-credential-sentinel';
const size = (data: unknown) => Buffer.byteLength(JSON.stringify(data));

async function temporary() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'compact-backend-')));
  onTestFinished(() => rm(parent, { recursive: true, force: true }));
  return parent;
}
async function mixed() {
  const root = await temporary();
  await Promise.all(
    ['go.mod', 'Cargo.toml', 'src', 'srijika.bindings.json'].map((file) =>
      cp(new URL(file, fixture), join(root, file), { recursive: true }),
    ),
  );
  return root;
}
interface Page {
  backend: { target: string; mode: string; readOnly: boolean };
  owner: {
    id: string;
    location: { file: string; start: number; end: number; column: number; line: number };
  };
  revision: string;
  total: number;
  items: {
    node: { id: string; label: string; kind: string; location: { file: string } };
    path: { reason: string }[];
  }[];
  tests: string[];
  nextOffset: number | null;
}
async function connect(root: string) {
  const server = createSrijikaMcpServer({ projectRoot: root });
  const client = new Client({ name: 'orders-client', version: '1' });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  await server.connect(host);
  await client.connect(caller);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  const call = (args: Record<string, unknown>, name = inspect) =>
    client.callTool({ name, arguments: args });
  async function result<T = Page>(args: Record<string, unknown>, name = inspect) {
    const reply = await call(args, name);
    expect(reply.isError, JSON.stringify(reply.content)).not.toBe(true);
    expect(JSON.stringify(reply)).not.toContain(secret);
    return (reply.structuredContent as { result: T }).result;
  }
  return { call, result };
}

it.each([
  ['typescript', 'quote.ts', 'quote'],
  ['go', 'quote.go', 'Quote'],
  ['rust', 'quote.rs', 'quote'],
] as const)(
  'returns the %s owner, shortest test paths and byte-limited pages at one revision',
  async (target, file, symbol) => {
    const root = await mixed();
    const path = join(root, base + file);
    await mkdir(join(root, 'tests'));
    await Promise.all([
      writeFile(join(root, '.env'), 'TOKEN=' + secret),
      writeFile(join(root, 'tests/quote.test.ts'), 'import "../' + base + 'quote";\n'),
      writeFile(
        join(root, base + 'quote_test.go'),
        'package quote\nimport "testing"\nfunc TestQuote(t *testing.T) { _ = Quote }\n',
      ),
      appendFile(
        join(root, base + 'quote.rs'),
        '\n#[test]\nfn checks_quote() { let _ = quote; }\n',
      ),
      writeFile(join(root, 'tests/unrelated.test.ts'), 'const name = "unrelated";\n'),
    ]);
    const source = '// 🥗 ' + secret + ' ' + symbol + '\n' + (await readFile(path, 'utf8'));
    await writeFile(path, source);
    const { call, result } = await connect(root);
    expect((await call({ node: operation })).isError).toBe(true);
    const selected = await result({ target, node: operation, view: 'owner' });
    const { revision, owner } = selected;
    expect(selected.backend).toEqual({ target, mode: 'managed', readOnly: false });
    expect(owner.location.file).toBe(base + file);
    const { line, column, start, end } = owner.location;
    expect(source.slice(start, end)).toBe(symbol);
    expect(source.split('\n')[line - 1]!.slice(column - 1, column - 1 + symbol.length)).toBe(
      symbol,
    );
    const tests = await result({ target, node: field, view: 'tests', revision });
    expect(tests.tests.length).toBeGreaterThan(0);
    expect(
      tests.items.every(
        (hit) =>
          hit.node.kind === 'test' && hit.path.length && hit.path.every((edge) => edge.reason),
      ),
    ).toBe(true);
    expect(JSON.stringify(tests)).not.toContain('unrelated');
    const focus = await result(
      { target, selector: field, revision, limit: 2, bytes: 4096 },
      'srijika_context',
    );
    expect(focus.backend).toEqual(selected.backend);
    expect(size(focus)).toBeLessThanOrEqual(4096);
    const first = await result({ target, node: field, bytes: 2048, revision });
    expect(size(first)).toBeLessThanOrEqual(2048);
    expect(first.nextOffset).toBeGreaterThan(0);
    const next = await result({ target, node: field, revision, offset: first.nextOffset });
    expect(next.items[0]!.node.id).not.toBe(first.items[0]!.node.id);
    expect(next.total).toBe(first.total);
    expect((await call({ target, node: field, revision, offset: first.total + 1 })).isError).toBe(
      true,
    );
    console.info('Quote inspection bytes', target, {
      owner: size(selected),
      tests: size(tests),
      context: size(focus),
    });
    await appendFile(path, '\n');
    expect((await call({ target, node: operation, view: 'owner', revision })).isError).toBe(true);
    expect((await call({ target, selector: field, revision }, 'srijika_context')).isError).toBe(
      true,
    );
  },
  30000,
);

it('excludes sensitive metadata, rejects unsupported input and hides parser excerpts and paths', async () => {
  const root = await mixed(),
    target = 'go';
  const { call, result } = await connect(root);
  const file = base + 'quote.go';
  await writeFile(
    join(root, 'srijika.connections.json'),
    JSON.stringify({
      version: 1,
      nodes: [{ id: 'test/hidden', kind: 'test', label: 'Bearer ' + secret, file, line: 1 }],
      edges: [{ from: 'test/hidden', to: operation, reason: 'TOKEN=' + secret, file, line: 1 }],
    }),
  );
  const response = await result({ target, node: operation });
  expect(JSON.stringify(response)).not.toContain('test/hidden');
  for (const args of [
    { node: '../other' },
    { search: '.env' },
    { node: operation, apply: true },
    { node: field, view: 'owner' },
    { node: field, bytes: 200 },
    { node: 'file/' + secret, view: 'tests' },
  ]) {
    const denied = await call({ target, ...args });
    expect(denied.isError).toBe(true);
    expect(JSON.stringify(denied)).not.toContain(secret);
  }
  await writeFile(join(root, 'srijika.bindings.json'), '{"token":"' + secret + '"');
  for (const name of [inspect, 'srijika_context']) {
    const denied = await call(
      name === inspect ? { target, node: field } : { target, selector: field },
      name,
    );
    expect(denied.isError).toBe(true);
    expect(JSON.stringify(denied)).not.toContain(secret);
    expect(JSON.stringify(denied)).not.toContain(root);
  }
}, 15000);

it('scopes an architecture-only graph to its API and marks managed edits unavailable', async () => {
  const root = join(await temporary(), 'own');
  const choice = workspaceChoice({ target: 'typescript', mode: 'architecture-only' });
  await createConfiguredWorkspace(root, choice, {});
  const { call, result } = await connect(root);
  const search = await result({ search: 'src/' });
  expect(search.backend).toMatchObject({
    target: 'typescript',
    mode: 'architecture-only',
    readOnly: true,
  });
  expect(search.total).toBeGreaterThan(0);
  const entry = await result({ selector: 'file:src/features/orders/public.ts' }, 'srijika_context');
  expect(entry.backend).toEqual(search.backend);
  expect(JSON.stringify(entry)).toContain('apps/api/');
  expect((await call({ search: 'src/', target: 'rust' })).isError).toBe(true);
});

const pythonSample = new URL('../../examples/python-gateway/', import.meta.url);
const summary = 'orders/operation/summary';
const morning = 'orders/field/morning';
const python = { target: 'python' };
const change = { resource: 'orders', field: 'morning', flag: 'filter', enabled: true };
const actionFile = 'src/features/orders/operations/summary/summary.py';

async function sales() {
  const root = await temporary();
  await cp(pythonSample, root, { recursive: true });
  await mkdir(join(root, 'tests'));
  await Promise.all([
    writeFile(join(root, '.env'), 'TOKEN=' + secret),
    writeFile(
      join(root, 'tests/test_sales.py'),
      'from worker import summarize as report\n\ndef test_sales():\n    assert report({"morning": 2, "evening": 3})["gross"] == 5\n',
    ),
    writeFile(join(root, 'tests/test_unrelated.py'), 'def test_unrelated():\n    pass\n'),
    appendFile(join(root, actionFile), '\n# ' + secret + '\n'),
  ]);
  return { root, ...(await connect(root)) };
}

it('traces the same Orders action to its selected host, worker and affected tests', async () => {
  const { root, call, result } = await sales();
  expect((await call({ node: summary })).isError).toBe(true);
  for (const target of ['typescript', 'python']) {
    const answer = await result({ target, node: summary, view: 'owner' });
    const at = answer.owner.location;
    expect(at.file).toBe(target === 'python' ? actionFile : actionFile.replace(/\.py$/u, '.ts'));
    expect((await readFile(join(root, at.file), 'utf8')).slice(at.start, at.end)).toBe('summary');
    expect(size(answer)).toBeLessThanOrEqual(16384);
  }
  const first = await result({ ...python, node: morning, limit: 1, bytes: 2048 });
  expect(size(first)).toBeLessThanOrEqual(2048);
  expect(first.nextOffset).toBe(1);
  const { revision } = first;
  const second = await result({ ...python, node: morning, offset: first.nextOffset, revision });
  expect(second.items[0]?.node.id).not.toBe(first.items[0]?.node.id);
  const upstream = await result({ ...python, node: summary, direction: 'upstream', revision });
  expect(upstream.items.map((row) => row.node.id)).toContain('gateway/sales');
  const tests = await result({ ...python, node: morning, view: 'tests', revision });
  const worker = tests.items.find((row) => row.node.label === 'test_sales');
  expect(worker?.node.location.file).toBe('tests/test_sales.py');
  expect(worker?.path.every((edge) => edge.reason)).toBe(true);
  expect(JSON.stringify(tests)).not.toContain('unrelated');
  const context = await result(
    { ...python, selector: morning, revision, bytes: 4096, limit: 2 },
    'srijika_context',
  );
  expect(context.backend.target).toBe('python');
  expect(size(context)).toBeLessThanOrEqual(4096);
  for (const node of ['../elsewhere.py', '.env', '/tmp/hidden.py']) {
    const response = await call({ ...python, node });
    expect(response.isError).toBe(true);
    expect(JSON.stringify(response)).not.toContain(root);
  }
  await appendFile(join(root, 'worker.py'), '\n# updated implementation\n');
  expect((await call({ ...python, node: morning, offset: 1, revision })).isError).toBe(true);
});

it('rejects stale Python plans and changes only the reviewed resource flag', async () => {
  const { root, call, result } = await sales();
  const declaration = join(root, 'src/features/orders/orders.resource.ts');
  const action = join(root, actionFile);
  const original = await readFile(declaration, 'utf8');
  const code = await readFile(action, 'utf8');
  const preview = async () => {
    const { revision } = await result({ ...python, node: morning });
    const request = { ...python, change, revision };
    const plan = await result<{
      planId: string;
      file: string;
      start: number;
      end: number;
      after: string;
      affectedTests: string[];
    }>(request, 'srijika_backend_plan');
    expect(plan.file).toBe('src/features/orders/orders.resource.ts');
    const matches = await result({ ...python, node: morning, revision, view: 'tests' });
    expect(matches.tests.length).toBeGreaterThan(0);
    expect(matches.items.find((row) => row.node.label === 'test_sales')?.node.id).toBeTruthy();
    expect(plan.affectedTests).toEqual(matches.tests);
    return { plan, args: { ...request, planId: plan.planId } };
  };
  const prior = await preview();
  await appendFile(action, '\n# handwritten adjustment\n');
  expect((await call(prior.args, 'srijika_backend_apply')).isError).toBe(true);
  expect(await readFile(declaration, 'utf8')).toBe(original);
  const { plan, args } = await preview();
  expect(
    (await call({ ...args, change: { ...change, field: 'evening' } }, 'srijika_backend_apply'))
      .isError,
  ).toBe(true);
  await result(args, 'srijika_backend_apply');
  expect(await readFile(declaration, 'utf8')).toBe(
    original.slice(0, plan.start) + plan.after + original.slice(plan.end),
  );
  expect(await readFile(action, 'utf8')).toBe(code + '\n# handwritten adjustment\n');
});

it('keeps Python resource literals read-only while showing the bound handler', async () => {
  const root = await temporary();
  await cp(new URL('../../examples/python-orders/', import.meta.url), root, { recursive: true });
  const { result, call } = await connect(root);
  const file = join(root, 'src/features/orders/orders.resource.py');
  const original = await readFile(file, 'utf8');
  const { revision, owner } = await result({
    ...python,
    node: 'orders/operation/cancel',
    view: 'owner',
  });
  expect(owner.location.file).toBe('src/features/orders/operations/cancel/cancel.py');
  const request = { ...python, revision, change: { ...change, field: 'amount' } };
  const preview = await call(request, 'srijika_backend_plan');
  expect(preview.isError).toBe(true);
  expect(JSON.stringify(preview.content)).toContain(
    'Edit the native resource declaration manually',
  );
  const apply = await call({ ...request, planId: '0'.repeat(64) }, 'srijika_backend_apply');
  expect(apply.isError).toBe(true);
  expect(await readFile(file, 'utf8')).toBe(original);
});

it('detects a standalone Python marker and keeps source-only projects read-only', async () => {
  const root = await temporary();
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'srijika.python.json'), JSON.stringify({ version: 1 }));
  await writeFile(join(root, 'src/main.py'), 'def run():\n    pass\n');
  const { call, result } = await connect(root);
  const answer = await result({ search: 'main.py' });
  expect(answer.backend).toEqual({ ...python, mode: 'architecture-only', readOnly: true });
  expect((await call({ ...python, change }, 'srijika_backend_plan')).isError).toBe(true);
  expect(
    (await call({ ...python, change, planId: '0'.repeat(64) }, 'srijika_backend_apply')).isError,
  ).toBe(true);
  expect((await call({ target: 'rust', search: 'main.py' })).isError).toBe(true);
});
