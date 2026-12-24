import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as z from 'zod/v4';
import { apiRoot, selector, sizes, unrelatedTest, writeFixture } from './fixtures.ts';

const cli = fileURLToPath(new URL('../../../cli/dist/cli.mjs', import.meta.url));
const mcp = fileURLToPath(new URL('../../dist/cli.mjs', import.meta.url));
const run = promisify(execFile);
const modes = ['legacy', 'auto'] as const;
type Mode = (typeof modes)[number];
type Transport = 'cli' | 'mcp';
type PageReader = (cursor: Cursor) => Promise<{ page: unknown; bytes: number }>;
interface Cursor {
  offset?: number;
  revision?: string;
}

const cursorSchema = z.object({
  revision: z.string(),
  offset: z.number(),
  nextOffset: z.number().nullable(),
  items: z.array(z.unknown()),
});
const oldFact = z.object({
  id: z.string(),
  kind: z.string(),
  file: z.string(),
  line: z.number(),
  column: z.number(),
  relation: z.string(),
  distance: z.number(),
  inferred: z.boolean().default(false),
});
const newFact = z.tuple([
  z.string().nullable(),
  z.string(),
  z.string(),
  z.number(),
  z.number(),
  z.string(),
  z.number(),
  z.union([z.literal(0), z.literal(1)]),
]);
const legacyOther = z.union([
  z.object({ kind: z.literal('test'), file: z.string() }),
  z.object({ kind: z.literal('warning'), message: z.string() }),
]);
const compactOther = z.tuple([z.enum(['test', 'warning']), z.string()]);

function decode(value: unknown, mode: Mode) {
  if (mode === 'auto') {
    const other = compactOther.safeParse(value);
    if (other.success) return JSON.stringify(other.data);
    const [id, kind, file, line, column, relation, distance, inferred] = newFact.parse(value);
    return JSON.stringify([
      id ?? 'file/' + file,
      kind,
      file,
      line,
      column,
      relation,
      distance,
      !!inferred,
    ]);
  }
  const other = legacyOther.safeParse(value);
  if (other.success)
    return JSON.stringify(
      other.data.kind === 'test' ? ['test', other.data.file] : ['warning', other.data.message],
    );
  const { id, kind, file, line, column, relation, distance, inferred } = oldFact.parse(value);
  return JSON.stringify([id, kind, file, line, column, relation, distance, inferred]);
}

async function workload(read: PageReader, mode: Mode) {
  const descriptions: string[] = [];
  let cursor: Cursor = {};
  let bytes = 0,
    pages = 0;
  const start = performance.now();
  for (;;) {
    const response = await read(cursor);
    const page = cursorSchema.parse(response.page);
    bytes += response.bytes;
    pages++;
    descriptions.push(...page.items.map((row) => decode(row, mode)));
    assert(pages <= 20, 'Task did not complete within the sample page limit.');
    assert.equal(page.offset, cursor.offset ?? 0);
    if (page.nextOffset === null) break;
    assert(page.nextOffset > page.offset, 'The benchmark needs a larger token override.');
    if (cursor.revision !== undefined) assert.equal(page.revision, cursor.revision);
    cursor = { offset: page.nextOffset, revision: page.revision };
  }
  const ms = performance.now() - start;
  return { descriptions: descriptions.sort(), pages, bytes, ms };
}

async function cliPage(root: string, query: string, mode: Mode, cursor: Cursor) {
  const { stdout } = await run(
    process.execPath,
    [
      cli,
      'task',
      query,
      '--project',
      root,
      ...(mode === 'auto' ? ['--profile', 'auto'] : []),
      ...(cursor.revision !== undefined
        ? ['--offset', String(cursor.offset), '--revision', cursor.revision]
        : []),
    ],
    { cwd: root, timeout: 30000 },
  );
  const text = stdout.trimEnd();
  return { page: JSON.parse(text) as unknown, bytes: Buffer.byteLength(text, 'utf8') };
}

async function measure(root: string, query: string, transport: Transport, mode: Mode) {
  const client =
    transport === 'mcp'
      ? new Client({ name: 'srijika-task-packing', version: '1.0.0' })
      : undefined;
  try {
    if (client)
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [mcp, '--project', root, '--profile', 'context'],
          cwd: root,
          stderr: 'pipe',
        }),
      );
    const read: PageReader = client
      ? async (cursor) => {
          const result = await client.callTool({
            name: 'srijika_task',
            arguments: { selector: query, ...cursor, ...(mode === 'auto' && { profile: 'auto' }) },
          });
          assert(!result.isError, 'MCP task failed.');
          return {
            page: z.object({ result: z.unknown() }).parse(result.structuredContent).result,
            bytes: Buffer.byteLength(JSON.stringify(result), 'utf8'),
          };
        }
      : (cursor) => cliPage(root, query, mode, cursor);
    const cold = await workload(read, mode);
    const repeats: number[] = [];
    for (let index = 0; index < 5; index++) {
      const sample = await workload(read, mode);
      assert.deepEqual(sample.descriptions, cold.descriptions);
      assert.equal(sample.bytes, cold.bytes);
      assert.equal(sample.pages, cold.pages);
      repeats.push(sample.ms);
    }
    repeats.sort((a, b) => a - b);
    return {
      items: cold.descriptions,
      pages: cold.pages,
      bytes: cold.bytes,
      estimatedTokens: Math.ceil(cold.bytes / 3),
      firstMs: cold.ms,
      repeatMedianMs: repeats[2],
      repeatP95Ms: repeats[4],
    };
  } finally {
    await client?.close();
  }
}

const root = await mkdtemp(join(await realpath(tmpdir()), 'srijika-task-packing-'));
try {
  for (const size of sizes) {
    const project = join(root, size);
    const fixture = await writeFixture(project, size);
    const cases = size === 'small' ? [selector, unrelatedTest] : [selector];
    for (const query of cases) {
      for (const transport of ['cli', 'mcp'] as const) {
        const [{ items: legacyItems, ...legacy }, { items: autoItems, ...auto }] = [
          await measure(join(project, apiRoot), query, transport, modes[0]),
          await measure(join(project, apiRoot), query, transport, modes[1]),
        ];
        assert.deepEqual(
          autoItems,
          legacyItems,
          'Compact decoding lost or changed required evidence.',
        );
        console.log(
          JSON.stringify({
            size,
            fixture: fixture.revision,
            query,
            transport,
            node: process.version,
            factsCompared: autoItems.length,
            missedDependencies: 0,
            measuredUsage: null,
            legacy,
            auto,
          }),
        );
      }
    }
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
