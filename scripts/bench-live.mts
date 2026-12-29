import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs, promisify } from 'node:util';
import {
  loadProjectImpact,
  readContextPage,
} from '../packages/developer-engine/src/backend/context.js';
import { contextAcknowledgement } from '../packages/developer-engine/src/backend/context-session.js';
import type { ImpactCacheStats } from '../packages/developer-engine/src/backend/impact-cache.js';
import { readLiveContext } from '../packages/developer-engine/src/backend/live.js';

const { values } = parseArgs({
  options: {
    samples: { type: 'string', default: '5' },
    'max-live-ms': { type: 'string' },
  },
});
const samples = Number(values.samples);
assert(Number.isSafeInteger(samples) && samples >= 3 && samples <= 25, 'Choose 3–25 samples.');
const maxLive = values['max-live-ms'] === undefined ? undefined : Number(values['max-live-ms']);
assert(
  maxLive === undefined || (Number.isFinite(maxLive) && maxLive > 0),
  'Choose a positive time limit.',
);

const cli = join(import.meta.dirname, '..', 'packages', 'cli', 'dist', 'cli.mjs');
const selector = 'file:src/price.ts';
const work = await realpath(await mkdtemp(join(tmpdir(), 'live-bench-')));
const root = join(work, 'shop');
process.env['XDG_CACHE_HOME'] = work;
process.env['XDG_STATE_HOME'] = work;
process.env['TMPDIR'] = work;
const project = ['--project', root];
const exec = promisify(execFile);

async function command(...args: string[]): Promise<unknown> {
  const { stdout } = await exec(process.execPath, [cli, ...args, ...project], {
    cwd: work,
    timeout: 30000,
  });
  return JSON.parse(stdout) as unknown;
}

async function fixture() {
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'srijika.config.json'), '{}');
  const write = (name: string, body: string) => writeFile(join(root, 'src', name + '.ts'), body);
  await write('tax', 'export const tax = 3;');
  await write('fee', 'export const fee = 4;');
  await write('price', "export { tax as price } from './tax';");
  await write('order', "export { price } from './price';");
  await write('order.test', "import './order';");
  for (let i = 0; i < 123; i++)
    await write(
      'stock' + i,
      i % 3 ? "import './stock" + (i - 1) + "';" : 'export const stock = ' + i + ';',
    );
  return () => write('price', "export { fee as price } from './fee';");
}

const rounded = (time: number) => Math.round(time * 100) / 100;

async function measure<T>(run: () => Promise<T>) {
  const start = performance.now();
  const result = await run();
  return { result, ms: performance.now() - start };
}

async function median(run: () => Promise<unknown>, expected: unknown) {
  const times: number[] = [];
  for (let sample = 0; sample < samples; sample++) {
    const { result, ms } = await measure(run);
    assert.deepEqual(result, expected);
    times.push(ms);
  }
  times.sort((a, b) => a - b);
  return (times[Math.floor((samples - 1) / 2)]! + times[Math.floor(samples / 2)]!) / 2;
}

function size(page: unknown) {
  const bytes = Buffer.byteLength(JSON.stringify(page));
  return { bytes, estimatedTokens: Math.ceil(bytes / 3) };
}

let stats: ImpactCacheStats['incremental'];
async function memory() {
  const { graph } = await loadProjectImpact(root, undefined, {
    onStats(info) {
      stats = info.incremental;
    },
  });
  return readContextPage(root, graph, selector, { compactV2: true });
}

async function benchmark() {
  const edit = await fixture();
  const clean = () => command('context', selector, '--compact-v2', '--cache', 'off', '--no-record');
  const live = () => readLiveContext(root, { selector }, { required: true });
  const liveCli = () => command('live', 'read', selector, '--require-live');
  const cold = await measure(clean);
  const local = await measure(memory);
  assert.deepEqual(local.result, cold.result);
  assert.equal(stats?.reason, 'initial');
  const cleanMs = await median(clean, cold.result);
  const memoryMs = await median(memory, cold.result);
  assert.equal(stats?.reused, 128);
  const warm = stats;
  const start = performance.now();
  const server = spawn(process.execPath, [cli, 'live', 'serve', ...project], {
    cwd: work,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(server, 'close') as Promise<[number | null, NodeJS.Signals | null]>;
  const lines = createInterface({ input: server.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(30000) }) as Promise<[string]>,
      exited.then(() => {
        throw new Error('Live service exited before readiness. Build the current CLI first.');
      }),
    ]);
    assert.equal((JSON.parse(line) as { ready?: boolean }).ready, true);
    const readyMs = performance.now() - start;
    const first = await measure(live);
    assert.deepEqual(first.result, cold.result);
    assert(!('session' in first.result));
    const ack = contextAcknowledgement(first.result);
    const repeat = () => readLiveContext(root, { selector, ack }, { required: true });
    const receipt = { session: 'unchanged', base: ack };
    const liveMs = await median(live, cold.result);
    const liveCliMs = await median(liveCli, cold.result);
    const receiptMs = await median(repeat, receipt);
    const batch = () => Promise.all(Array.from({ length: 4 }, live));
    const batchMs = await median(
      batch,
      Array.from({ length: 4 }, () => cold.result),
    );
    await edit();
    const edited = await measure(repeat);
    assert(!('session' in edited.result), 'An edit must replace the acknowledged page.');
    assert.notEqual(edited.result.revision, first.result.revision);
    assert.notDeepEqual(edited.result.items, first.result.items);
    const editedClean = await measure(clean);
    assert.deepEqual(edited.result, editedClean.result);
    const editedLocal = await measure(memory);
    assert.deepEqual(editedLocal.result, editedClean.result);
    assert.equal(stats?.rebuilt, 3);
    assert.equal(stats?.reused, 125);
    const afterEdit = stats;
    assert.deepEqual(await liveCli(), editedClean.result);
    await exec(process.execPath, [cli, 'live', 'stop', ...project], { cwd: work, timeout: 30000 });
    const [code] = await onceClosed();
    assert.equal(code, 0);
    await assert.rejects(live, /No live session/);
    const fallback = await measure(() => readLiveContext(root, { selector }));
    assert.deepEqual(fallback.result, editedClean.result);
    console.log(
      JSON.stringify(
        {
          runtime: process.version,
          platform: process.platform,
          samples,
          files: 128,
          firstMs: {
            cleanCli: rounded(cold.ms),
            memory: rounded(local.ms),
            serviceReady: rounded(readyMs),
            live: rounded(first.ms),
            serviceAndRead: rounded(readyMs + first.ms),
          },
          medianMs: {
            cleanCli: rounded(cleanMs),
            memory: rounded(memoryMs),
            liveCli: rounded(liveCliMs),
            live: rounded(liveMs),
            unchanged: rounded(receiptMs),
            fourConcurrent: rounded(batchMs),
          },
          afterEditMs: {
            cleanCli: rounded(editedClean.ms),
            memory: rounded(editedLocal.ms),
            live: rounded(edited.ms),
            stoppedFallback: rounded(fallback.ms),
          },
          payloads: {
            full: size(first.result),
            unchanged: size(receipt),
            edited: size(edited.result),
          },
          memory: { warm, afterEdit },
        },
        null,
        2,
      ),
    );
    if (maxLive !== undefined)
      assert(liveMs <= maxLive, 'Live median exceeded the requested limit.');
  } finally {
    lines.close();
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
    await exited;
  }

  async function onceClosed() {
    let timeout: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        exited,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Live service did not stop.')), 10000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }
}

try {
  await benchmark();
} finally {
  await rm(work, { recursive: true, force: true });
}
