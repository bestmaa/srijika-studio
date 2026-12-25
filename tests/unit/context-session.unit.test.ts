import {
  mkdtemp,
  mkdir,
  realpath,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';
import {
  contextAcknowledgement,
  loadProjectImpact,
  readContextPage,
  readTaskProfile,
  restoreContextSession,
  type SessionPatch,
} from '../../packages/developer-engine/src';

let parent: string, root: string;
const selector = 'src/common.ts';
const session = 'inventory';
const disk = { session, cache: 'disk' as const };
const source = "import './common';";
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

async function checkout(folder: string) {
  await mkdir(join(folder, 'src'), { recursive: true });
  await writeFile(join(folder, 'srijika.config.json'), '{}');
  await writeFile(join(folder, selector), 'export const cost=5;');
  await Promise.all(
    Array.from({ length: 24 }, (_, i) =>
      writeFile(join(folder, 'src/consumer' + i + '.ts'), source),
    ),
  );
}
beforeEach(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), 'page-session-')));
  vi.stubEnv('XDG_CACHE_HOME', parent);
  root = join(parent, 'shop');
  await checkout(root);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(parent, { recursive: true, force: true });
});
const graph = async (folder = root) => (await loadProjectImpact(folder)).graph;

it('reconstructs sorted changes and removals across edits, renames and deletion in every encoding', async () => {
  const formats = [{}, { compact: true }, { compactV2: true }];
  const first = await graph();
  const bases = await Promise.all(
    formats.map(async (options) => {
      const fresh = await readContextPage(root, first, selector, options);
      expect(await readContextPage(root, first, selector, options, disk)).toEqual(fresh);
      return fresh;
    }),
  );
  const file = join(root, 'src/consumer1.ts');
  const renamed = join(root, 'src/renamed.ts');
  for (const edit of [
    () => writeFile(file, source + ' export const updated=true;'),
    () => rename(file, renamed),
    () => rm(renamed),
  ]) {
    await edit();
    const current = await graph();
    for (const [i, options] of formats.entries()) {
      const base = bases[i]!;
      const fresh = await readContextPage(root, current, selector, options);
      const wire = await readContextPage(root, current, selector, options, {
        ...disk,
        ack: contextAcknowledgement(base),
      });
      if (!('session' in wire) || wire.session !== 'changed') throw new Error('Expected patch');
      expect(bytes(wire)).toBeLessThan(bytes(fresh));
      expect(JSON.stringify(restoreContextSession(wire, base))).toBe(JSON.stringify(fresh));
      expect(() => restoreContextSession(wire)).toThrow();
      expect(() => restoreContextSession(wire, fresh)).toThrow();
      expect(() => restoreContextSession({ ...wire, removed: [101] }, base)).toThrow();
      expect(() => restoreContextSession({ ...wire, order: [2, 2] }, base)).toThrow();
      expect(() =>
        restoreContextSession({ ...wire, page: { ...wire.page, total: 0 } }, base),
      ).toThrow();
      if (current.nodes.some((node) => node.label === 'renamed.ts')) {
        expect(wire.removed).toHaveLength(1);
        expect(wire.page.items).toHaveLength(1);
      }
      bases[i] = fresh;
    }
  }
});

it('binds acknowledgements to exact pages, selectors, scope, permissions and checkout identity', async () => {
  const current = await graph();
  const options = { limit: 5 };
  const page = await readContextPage(root, current, selector, options);
  const read = (ack?: string) =>
    readContextPage(root, current, selector, options, { ...disk, ack });
  const ack = contextAcknowledgement(page);
  expect(await read(ack)).toEqual(page);
  expect(await read(ack)).toEqual({ session: 'unchanged', base: ack });
  const neighbor = await readContextPage(root, current, selector, { ...options, offset: 5 });
  expect(neighbor.revision).toBe(page.revision);
  for (const missing of [undefined, page.revision, contextAcknowledgement(neighbor), 'invalid'])
    expect(await read(missing)).toEqual(page);
  for (const request of [
    { ...disk, session: 'another' },
    { ...disk, scope: ['different'] },
    { ...disk, cache: 'off' as const },
  ])
    expect(await readContextPage(root, current, selector, options, { ...request, ack })).toEqual(
      page,
    );
  expect(
    await readContextPage(root, current, 'file/' + selector, options, { ...disk, ack }),
  ).toEqual(page);
  for (const variant of [{ limit: 6 }, { ...options, compactV2: true }, { ...options, offset: 5 }])
    expect(
      await readContextPage(root, current, selector, variant, { ...disk, ack }),
    ).not.toHaveProperty('session');
  const other = join(parent, 'second');
  await checkout(other);
  expect(
    await readContextPage(other, await graph(other), selector, options, { ...disk, ack }),
  ).toEqual(page);
  await rename(root, join(parent, 'old'));
  await checkout(root);
  expect(await readContextPage(root, await graph(), selector, options, { ...disk, ack })).toEqual(
    page,
  );
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: ['src/consumer0.ts'] }),
  );
  const filtered = await readContextPage(root, current, selector, options, { ...disk, ack });
  expect(filtered).toEqual(await readContextPage(root, current, selector, options));
  expect(JSON.stringify(filtered)).not.toContain('consumer0.ts');
});

it('handles parallel readers, expiration, corrupt storage, disabled caching and clearing', async () => {
  const current = await graph();
  const page = await readContextPage(root, current, selector);
  const ack = contextAcknowledgement(page);
  const readers = Array.from({ length: 8 }, (_, i) => ({ ...disk, session: session + i, ack }));
  const run = () =>
    Promise.all(readers.map((options) => readContextPage(root, current, selector, {}, options)));
  expect(await run()).toEqual(readers.map(() => page));
  expect(await run()).toEqual(readers.map(() => ({ session: 'unchanged', base: ack })));
  const directory = join(parent, '.srijika-graph-cache');
  const file = join(
    directory,
    (await readdir(directory)).find((name) => name.startsWith('session-'))!,
  );
  expect(await readFile(file, 'utf8')).not.toMatch(/inventory|consumer|common|shop|src\//);
  await writeFile(file, '{}');
  expect(await run()).toEqual(readers.map(() => page));
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60 * 1000);
  expect(await run()).toEqual(readers.map(() => page));
  clock.mockRestore();
  await loadProjectImpact(root, undefined, { cache: 'clear' });
  expect(await readdir(directory)).toEqual([]);
  await readContextPage(root, current, selector, {}, { session, cache: 'off' });
  expect(await readdir(directory)).toEqual([]);
  expect(await run()).toEqual(readers.map(() => page));
  const memory = { session, ack };
  expect(await readContextPage(root, current, selector, {}, memory)).toEqual(page);
  expect(await readContextPage(root, current, selector, {}, memory)).toHaveProperty(
    'session',
    'unchanged',
  );
  expect(await readContextPage(root, current, selector, {}, { ...memory, cache: 'clear' })).toEqual(
    page,
  );
  expect(await readContextPage(root, current, selector, {}, memory)).toEqual(page);
  expect(await readdir(directory)).toEqual([]);
});

it('isolates task decisions and cache permissions and preserves explicit receipts', async () => {
  const current = await graph();
  const options = {
    profile: 'auto' as const,
    tokens: 1200,
    decisions: [
      {
        selector: 'file/' + selector,
        id: 'review',
        note: 'retain pricing',
        revision: current.revision,
      },
    ],
  };
  const page = await readTaskProfile(root, current, selector, options);
  if (!('profile' in page)) throw new Error('Expected auto task');
  const request = { ...disk, ack: contextAcknowledgement(page) };
  expect(await readTaskProfile(root, current, selector, options, disk)).toEqual(page);
  expect(await readTaskProfile(root, current, selector, options, request)).toHaveProperty(
    'session',
    'unchanged',
  );
  expect(
    await readTaskProfile(root, current, selector, { profile: 'auto', tokens: 1200 }, request),
  ).not.toHaveProperty('session');
  const directory = join(parent, '.srijika-graph-cache');
  for (const name of await readdir(directory))
    expect(await readFile(join(directory, name), 'utf8')).not.toMatch(
      /review|retain pricing|inventory|common|consumer/,
    );
  await expect(readTaskProfile(root, current, selector, {}, disk)).rejects.toThrow(/auto/);
  await expect(readContextPage(root, current, selector, {}, { ack: request.ack })).rejects.toThrow(
    /session/,
  );
  await expect(readContextPage(root, current, selector, { delta: 'new' }, disk)).rejects.toThrow(
    /receipt/,
  );
  const receipt = (await readContextPage(root, current, selector, { delta: 'new' })).delta!
    .receipt!;
  expect((await readContextPage(root, current, selector, { delta: receipt })).delta?.status).toBe(
    'unchanged',
  );
});

type Page = { revision: string; items: unknown[] };
it('accepts only retained CLI and MCP bases, with cold memory after reconnect', async () => {
  async function cli(command: string, ...args: string[]) {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runSrijikaCli([command, selector, '--project', root, '--session', session, ...args]);
      return JSON.parse(String(output.mock.lastCall?.[0])) as Page;
    } finally {
      output.mockRestore();
    }
  }
  async function connect() {
    const server = createSrijikaMcpServer({ projectRoot: root, profile: 'context' });
    const client = new Client({ name: 'session-test', version: '1' });
    const [caller, host] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(host), client.connect(caller)]);
    return {
      close: async () => {
        await client.close();
        await server.close();
      },
      call: async (name: string, args: Record<string, unknown> = {}) => {
        const response = await client.callTool({ name, arguments: { session, selector, ...args } });
        expect(response.isError, JSON.stringify(response.content)).not.toBe(true);
        return (response.structuredContent as { result: Page | SessionPatch<Page> }).result;
      },
    };
  }
  const first = await connect();
  const second = await connect();
  try {
    for (const command of ['context', 'task']) {
      const args = command === 'task' ? ['--profile', 'auto'] : [];
      const page = await cli(command, ...args);
      const ack = contextAcknowledgement(page);
      const repeated = { session: 'unchanged', base: ack };
      expect(await cli(command, ...args, '--ack', ack)).toEqual(repeated);
      expect(await cli(command, ...args)).toEqual(page);
      const tool = 'srijika_' + command;
      const request = { ack, ...(command === 'task' && { profile: 'auto' }) };
      expect(await first.call(tool, request)).toEqual(page);
      expect(await first.call(tool, request)).toEqual(repeated);
      expect(await second.call(tool, request)).toEqual(page);
      await rename(join(root, 'src/consumer0.ts'), join(root, 'src/updated.ts'));
      const patch = await first.call(tool, request);
      expect(patch).toHaveProperty('session', 'changed');
      expect(restoreContextSession(patch, page)).toEqual(await cli(command, ...args));
      await rename(join(root, 'src/updated.ts'), join(root, 'src/consumer0.ts'));
    }
  } finally {
    await first.close();
    await second.close();
  }
});

it('compares fresh and restored task reads including the first transfer', async () => {
  for (const change of [false, true]) {
    const options = { profile: 'auto' as const, tokens: 1500 };
    let base: Page | undefined;
    let freshBytes = 0,
      sessionBytes = 0,
      freshMs = 0,
      sessionMs = 0;
    let file = join(root, 'src/consumer1.ts');
    for (let i = 0; i < 10; i++) {
      if (change && i) {
        const next = join(root, 'src/update' + i + '.ts');
        await rename(file, next);
        file = next;
      }
      const freshStart = performance.now();
      const full = await readTaskProfile(root, await graph(), selector, options);
      freshBytes += bytes(full);
      freshMs += performance.now() - freshStart;
      const sessionStart = performance.now();
      const wire = await readTaskProfile(root, await graph(), selector, options, {
        session: change ? 'edits' : 'stable',
        ack: base && contextAcknowledgement(base),
      });
      if (!('session' in wire) && !('profile' in wire)) throw new Error('Expected auto task');
      sessionBytes += bytes(wire);
      base = restoreContextSession<Page>(wire, base);
      sessionMs += performance.now() - sessionStart;
      expect(JSON.stringify(base)).toBe(JSON.stringify(full));
      expect(bytes(wire)).toBeLessThanOrEqual(3 * options.tokens);
    }
    expect(sessionBytes).toBeLessThan(freshBytes);
    if (process.env['SRIJIKA_SESSION_BENCHMARK'])
      console.info({ change, freshBytes, sessionBytes, freshMs, sessionMs });
  }
}, 30000);

it('keeps only disk acknowledgements across an engine restart', async () => {
  const snapshot = await graph();
  const full = await readContextPage(root, snapshot, selector);
  const ack = contextAcknowledgement(full);
  await readContextPage(root, snapshot, selector, {}, { session });
  await readContextPage(root, snapshot, selector, {}, disk);
  vi.resetModules();
  const restarted = await import('../../packages/developer-engine/src/backend/context');
  expect(await restarted.readContextPage(root, snapshot, selector, {}, { session, ack })).toEqual(
    full,
  );
  expect(await restarted.readContextPage(root, snapshot, selector, {}, { ...disk, ack })).toEqual({
    session: 'unchanged',
    base: ack,
  });
});
it('reuses receipts across source edits but resets them after a child rule changes', async () => {
  const file = join(root, 'src/srijika.disclosure.json');
  const policy = (term: string) =>
    writeFile(file, JSON.stringify({ version: 1, excludeText: [term] }));
  await policy('internal-only');
  const initial = await graph();
  const options = { compactV2: true };
  const page = await readContextPage(root, initial, selector, options);
  await readContextPage(root, initial, selector, options, disk);
  const first = await readContextPage(root, initial, selector, { ...options, delta: 'new' });
  const receipt = first.delta?.receipt;
  if (!receipt) throw new Error('Missing receipt');
  await rm(join(root, 'src/consumer5.ts'));
  const now = await graph();
  const patch = await readContextPage(root, now, selector, options, {
    ...disk,
    ack: contextAcknowledgement(page),
  });
  expect(patch).toMatchObject({ session: 'changed' });
  const changed = await readContextPage(root, now, selector, { ...options, delta: receipt });
  expect(changed.delta?.status).toBe('changed');
  await policy('exclude-after-change');
  const reset = await readContextPage(root, now, selector, { ...options, delta: receipt });
  expect(reset.delta?.status).toBe('fresh');
  expect(reset.revision).not.toBe(changed.revision);
});
