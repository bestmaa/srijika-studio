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
  async function result(args: Record<string, unknown>, name = inspect) {
    const reply = await call(args, name);
    expect(reply.isError, JSON.stringify(reply.content)).not.toBe(true);
    expect(JSON.stringify(reply)).not.toContain(secret);
    return (reply.structuredContent as { result: Page }).result;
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
