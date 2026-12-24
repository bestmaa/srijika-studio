import { mkdtemp, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  contextAcknowledgement,
  loadProjectImpact,
  projectQueries,
  saveDecision,
  saveUsage,
} from '../../packages/developer-engine/src';
import { writeSrijikaProject } from '../../packages/project-scaffold/src';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  createSrijikaMcpServer,
  type SrijikaMcpServerOptions,
} from '../../packages/mcp-server/src';
import { serverArguments } from '../../packages/mcp-server/src/profiles';

let home: string, root: string;
const selector = 'src/price.mjs';
const summary = { id: 'summary.owners' };
const tests = { id: 'tests.plan', selector };
const decisions = { id: 'decisions.list' };
const usage = { id: 'usage.totals' };
const permit = { queryDecisions: true, queryUsage: true };
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const contents = async () => (await readdir(home, { recursive: true })).sort();

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'query-')));
  root = join(home, 'shop');
  vi.stubEnv('XDG_STATE_HOME', home);
  vi.stubEnv('XDG_CACHE_HOME', home);
  await writeSrijikaProject(root, { projectName: 'query-shop', displayName: 'Shop' });
  await writeFile(join(root, selector), 'export const price=5;');
  await writeFile(
    join(root, 'src/price.test.mjs'),
    "import './price.mjs'; throw new Error('must not execute');",
  );
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

async function seed() {
  const { graph } = await loadProjectImpact(root);
  await saveDecision(root, {
    revision: graph.revision,
    selector: 'file/' + selector,
    note: 'Keep inventory independent.',
  });
  await saveUsage(root, {
    at: 1,
    task: 'tests',
    elapsedMs: 9,
    bytes: 123,
    input: null,
    output: null,
    cached: null,
    reused: 0,
    parsed: 3,
  });
}

async function cli(queries: unknown, allow = false) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const args = queries === 'capabilities' ? 'capabilities' : JSON.stringify(queries);
    const exit = await runSrijikaCli([
      'query',
      args,
      '--project',
      root,
      ...(allow ? ['--query-decisions', '--query-usage'] : []),
    ]);
    return { exit, result: JSON.parse(String(log.mock.lastCall?.[0])) as unknown };
  } finally {
    log.mockRestore();
  }
}

type ReadResult = {
  results: {
    index: number;
    id: string | null;
    ok: boolean;
    code?: string;
    page?: {
      revision: string;
      items: unknown[];
      total: number;
      nextOffset: number | null;
      omitted: number;
    };
  }[];
};
async function connect(options: SrijikaMcpServerOptions = {}) {
  const server = createSrijikaMcpServer({ profile: 'queries', projectRoot: root, ...options });
  const client = new Client({ name: 'read-tests', version: '1' });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  await Promise.all([server.connect(host), client.connect(caller)]);
  const list = async () => (await client.listTools()).tools;
  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: args });
  async function query(queries: unknown[]) {
    const request = { name: 'srijika_query', arguments: { queries } };
    const start = performance.now();
    const answer = await client.callTool(request);
    const ms = performance.now() - start;
    expect(answer.isError, JSON.stringify(answer.content)).not.toBe(true);
    return {
      result: (answer.structuredContent as { result: ReadResult }).result,
      bytes: bytes(request) + bytes(answer),
      ms,
    };
  }
  return { list, call, query };
}

it('preserves old profiles and requires an explicitly loaded group and private-data permissions', async () => {
  const read = await connect({ profile: 'context' });
  const discover = await connect({ profile: 'discover', groups: ['queries'] });
  for (const legacy of [read, discover, await connect({ profile: 'full' })]) {
    expect((await legacy.list()).map((t) => t.name)).not.toContain('srijika_query');
    expect((await legacy.call('srijika_query', { queries: [summary] })).isError).toBe(true);
  }
  await discover.call('srijika_load_tools', { group: 'queries' });
  const names = (await discover.list()).map((t) => t.name);
  expect(names).toEqual(expect.arrayContaining(['srijika_capabilities', 'srijika_query']));
  const caps = await discover.call('srijika_capabilities', {});
  expect(caps.structuredContent).toEqual({ result: (await cli('capabilities')).result });
  const queries = [
    summary,
    decisions,
    usage,
    { id: 'usage.clear' },
    { ...tests, runner: 'node' },
    { ...tests, project: '../other' },
  ];
  const result = await discover.query(queries);
  expect(result.result.results.map((row) => row.code)).toEqual([
    undefined,
    'DENIED',
    'DENIED',
    'DENIED',
    'INVALID_QUERY',
    'INVALID_QUERY',
  ]);
  expect(await cli(queries)).toEqual({ exit: 1, result: result.result });
  expect(() => serverArguments(['--query-usage'])).toThrow();
  expect(
    serverArguments(['--profile', 'discover', '--groups', 'queries', '--query-decisions']),
  ).toMatchObject({ queryDecisions: true });
});

it('compares page identity, permissions and cost for four successive reads and one batch', async () => {
  await seed();
  const before = await contents();
  const client = await connect(permit);
  const tools = await client.list();
  expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  const queries = [{ ...summary, limit: 1 }, tests, decisions, usage];
  const previous = [];
  for (const q of queries) previous.push(await client.query([q]));
  const batch = await client.query(queries);
  const rows = batch.result.results;
  expect(rows.map((r) => r.page)).toEqual(previous.map((r) => r.result.results[0]?.page));
  expect(rows.every((r) => r.ok)).toBe(true);
  expect(rows[0]?.page?.omitted).toBeGreaterThan(0);
  expect(rows[1]?.page?.items).toContainEqual(
    expect.objectContaining({ file: 'src/price.test.mjs' }),
  );
  expect(rows[2]?.page?.items[0]).toMatchObject({
    note: 'Keep inventory independent.',
    stale: false,
  });
  expect(rows[3]?.page?.items[0]).toMatchObject({ task: 'tests', bytes: 123, count: 1 });
  expect(await cli(queries, true)).toEqual({ exit: 0, result: batch.result });
  expect(await contents()).toEqual(before);
  const successive = previous.reduce(
    (sum, r) => ({ bytes: sum.bytes + r.bytes, ms: sum.ms + r.ms }),
    { bytes: 0, ms: 0 },
  );
  expect(batch.bytes).toBeLessThan(successive.bytes);
  if (process.env['SRIJIKA_QUERY_BENCHMARK'])
    console.info({
      initial: bytes(tools),
      successive,
      batch: { bytes: batch.bytes, ms: batch.ms },
    });
});

it('isolates stale, oversized and malformed reads without dropping neighboring results', async () => {
  const client = await connect();
  const q = { ...summary, limit: 1, bytes: 512 };
  const first = (await client.query([q])).result.results[0]!;
  expect(bytes(first)).toBeLessThanOrEqual(q.bytes);
  const next = { ...q, revision: first.page!.revision, offset: first.page!.nextOffset };
  expect((await client.query([next])).result.results[0]).toMatchObject({
    ok: true,
    page: { offset: 1 },
  });
  await writeFile(join(root, selector), 'export const price=6;');
  const requests = [
    next,
    { ...q, limit: 0 },
    null,
    { id: 'checks.report', profile: 'code' },
    tests,
  ];
  const batch = await client.query(requests);
  expect(batch.result.results.map((r) => r.code)).toEqual([
    'STALE',
    'INVALID_QUERY',
    'INVALID_QUERY',
    undefined,
    undefined,
  ]);
  expect(await cli(requests)).toEqual({ exit: 1, result: batch.result });
  expect((await client.query(Array(7).fill(summary))).result).toEqual({
    version: 1,
    code: 'INVALID_BATCH',
  });
  expect((await client.query([{ id: '__proto__' }])).result.results[0]?.code).toBe('DENIED');
  await rm(join(root, 'srijika.config.json'));
  expect((await client.query([q])).result.results[0]?.code).toBe('PROJECT_UNAVAILABLE');
});

it('returns full pages for lost, expired, disconnected and restricted references', async () => {
  await seed();
  const server = await connect(permit);
  const q = { ...decisions, session: 'retained' };
  const full = (await server.query([q])).result.results[0]!.page!;
  const ack = contextAcknowledgement(full);
  const request = { ...q, ack };
  expect((await server.query([request])).result.results[0]?.page).toEqual({
    session: 'unchanged',
    base: ack,
  });
  expect((await server.query([q])).result.results[0]?.page).toEqual(full);
  expect((await (await connect(permit)).query([request])).result.results[0]?.page).toEqual(full);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60 * 1000);
  expect((await server.query([request])).result.results[0]?.page).toEqual(full);
  clock.mockRestore();
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: ['inventory'] }),
  );
  const restricted = await server.query([request]);
  expect(restricted.result.results[0]?.page).toMatchObject({ withheld: 1, items: [] });
  expect(JSON.stringify(restricted)).not.toContain('inventory');
});

it('rejects individual host denials and active decision writers without creating locks', async () => {
  await seed();
  const store = join(home, '.srijika-memory-v1');
  const project = (await readdir(store))[0]!;
  await mkdir(join(store, project, 'decisions.lock'));
  const before = await contents();
  const result = await projectQueries(root, [summary, decisions, usage], {
    ...permit,
    authorizeQuery: async ({ capability }, read) => {
      if (capability === 'usage.totals') throw new Error('sensitive scope');
      return read();
    },
  });
  expect(result).toMatchObject({
    results: [{ ok: true }, { code: 'UNAVAILABLE' }, { code: 'DENIED' }],
  });
  expect(JSON.stringify(result)).not.toMatch(/sensitive scope|inventory/);
  expect(await contents()).toEqual(before);
});

it('enforces item budgets and hides a concurrent local usage write independently', async () => {
  await seed();
  await saveDecision(root, {
    selector: 'file/' + selector,
    revision: (await loadProjectImpact(root)).graph.revision,
    note: 'z'.repeat(500),
  });
  const dir = join(home, '.srijika-usage-v1');
  await mkdir(join(dir, (await readdir(dir))[0]! + '.lock'));
  const q = [{ ...decisions, bytes: 512, selector }, usage, summary];
  const server = await connect(permit);
  const result = await server.query(q);
  expect(result.result.results[0]?.page?.omitted).toBe(1);
  const page = result.result.results[0]!.page!;
  const follow = [{ ...q[0], offset: 1, revision: page.revision }, usage, summary];
  const next = await server.query(follow);
  expect(next.result.results.map((r) => r.code)).toEqual(['BUDGET', 'UNAVAILABLE', undefined]);
  expect(await cli(follow, true)).toEqual({ exit: 1, result: next.result });
});
