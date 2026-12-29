import type { BusinessFlow } from './flows.js';

export function scenarioSource(flows: readonly BusinessFlow[]) {
  const examples = flows.map(({ resource, detail, action, state, example: [title, value] }) => ({
    resource,
    detail,
    action,
    state,
    input: { title, [detail]: value },
  }));
  return `import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createClient } from '../../../packages/api-client/client.mjs';

interface Example {
  resource: string;
  detail: string;
  action: string;
  state: string;
  input: Record<string, string>;
}
const examples: Example[] = ${JSON.stringify(examples, null, 2)};

export type Dispatch = (request: Request) => Promise<Response>;
type RequestOptions = { cookie?: string; body?: object };
type Operation = (args: { id?: string; input: Record<string, string> }) =>
  Promise<{ data: Record<string, string | null> & { id: string } }>;

export async function exerciseProductFlow(root: string, dispatch: Dispatch) {
  const origin = 'http://localhost';
  const request = (path: string, { cookie, body }: RequestOptions = {}) => dispatch(new Request(origin + '/api/' + path, {
    headers: {
      ...(cookie && { cookie }),
      ...(body && { 'content-type': 'application/json', origin }),
    },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  }));
  async function send(path: string, status: number, input?: RequestOptions) {
    const response = await request(path, input);
    assert.equal(response.status, status, path);
    return response;
  }
  async function signIn(credentials: { username: string; password: string }) {
    const response = await send('_modules/auth/sign-in', 200, { body: credentials });
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    assert.match(cookie, /^sj_session=[a-f0-9]{64}$/);
    return cookie;
  }

  await send('_modules/auth/status', 200);
  const setup = (await readFile(join(root, '.srijika/owner-setup.txt'), 'utf8')).trim();
  const owner = { username: 'owner', password: randomUUID() };
  await send('_modules/auth/bootstrap', 200, { body: { ...owner, setup } });
  const ownerCookie = await signIn(owner);
  const reader = { username: 'reader', password: randomUUID() };
  await send('_modules/auth/create', 200, { cookie: ownerCookie, body: reader });
  await send('_modules/roles/role', 200, {
    cookie: ownerCookie,
    body: { name: 'Product Reader', permissions: examples.flatMap(({ resource }) => [
      'GET /api/' + resource, 'GET /api/' + resource + '/:id',
    ]) },
  });
  await send('_modules/roles/assign', 200, {
    cookie: ownerCookie,
    body: { username: reader.username, department: 'global', roles: ['Product Reader'] },
  });
  const readerCookie = await signIn(reader);
  const client = createClient({ baseUrl: origin, headers: { cookie: ownerCookie }, fetch: (url, init) =>
    dispatch(new Request(url, init)),
  }) as unknown as Record<string, Record<string, Operation>>;

  for (const { resource, detail, action, state, input } of examples) {
    await send(resource, 403);
    await send(resource, 403, { cookie: readerCookie, body: input });
    const operations = client[resource]!;
    const { data: item } = await operations['create']!({ input });
    assert.equal(item.title, input.title);
    assert.equal(item[detail], input[detail]);
    assert.equal(item.status, null);
    const record = resource + '/' + item.id;
    const route = record + '/' + action;
    await send(route, 403, { body: {} });
    await send(route, 403, { cookie: readerCookie, body: {} });
    const before = await (await send(record, 200, { cookie: readerCookie })).json();
    assert.equal(before.data.status, null);
    const { data: advanced } = await operations[action]!({ id: item.id, input: {} });
    assert.equal(advanced.status, state);
    assert.equal(advanced[detail], input[detail]);
    const saved = await (await send(record, 200, { cookie: readerCookie })).json();
    assert.equal(saved.data.status, state);
  }
}
`;
}

export const nodeTestSource = `import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadRuntimeBindings, startBackendAdapter } from '@srijika/cli/adapter';
import { exerciseProductFlow, type Dispatch } from './product-scenario.ts';

test('the product flow persists approved actions and denies readers and guests', async (context) => {
  const source = fileURLToPath(new URL('../', import.meta.url));
  const root = await mkdtemp(join(tmpdir(), 'srijika-product-flow-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['package.json', 'src', 'srijika.database.json', 'srijika.server.ts', 'srijika.modules.json']) {
    await cp(join(source, name), join(root, name), { recursive: true });
  }
  const require = createRequire(import.meta.url);
  const executable = join(dirname(require.resolve('@srijika/cli')), 'cli.mjs');
  const setup = (args: string[]) => JSON.parse(execFileSync(process.execPath, [executable, 'backend', 'setup', root, '--json', ...args], {
    encoding: 'utf8',
  })) as { planId: string };
  const { planId } = setup([]);
  setup(['--apply', planId]);
  let dispatch: Dispatch | undefined;
  const adapter = await startBackendAdapter(root, await loadRuntimeBindings(root), {
    version: 1,
    capabilities: ['sessions'],
    async start(service) { dispatch = service.dispatch; },
    async close() {},
  });
  try {
    assert.ok(dispatch);
    await exerciseProductFlow(root, dispatch);
  } finally {
    await adapter.close();
  }
});
`;
