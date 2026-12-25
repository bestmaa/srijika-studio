import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { readUsage } from '../../packages/cli/src/usage-store';
import type { UsageSummary } from '../../packages/cli/src/usage-summary';
import {
  createUsageRecorder,
  responseUsage,
  type UsageAdapter,
} from '../../packages/developer-engine/src/usage';

let base: string, root: string, web: string, api: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'measured-usage-')));
  vi.stubEnv('XDG_STATE_HOME', base);
  root = join(base, 'apps');
  web = join(root, 'web');
  api = join(root, 'api');
  for (const dir of [root, web, api]) await mkdir(dir);
  await writeFile(
    join(root, 'srijika.workspace.json'),
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'api', kind: 'api', root: 'api' },
        { id: 'web', kind: 'react', root: 'web' },
      ],
    }),
  );
  await writeFile(join(web, 'srijika.config.json'), '{}');
  await writeFile(join(api, 'srijika.rust.json'), '{"version":1}');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true });
});

async function invoke(project: string, ...args: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(await runSrijikaCli(['usage', ...args, '--project', project])).toBe(0);
    return String(log.mock.lastCall?.[0]);
  } finally {
    log.mockRestore();
  }
}

async function report(...args: string[]) {
  return JSON.parse(
    await invoke(root, 'show', '--scope', 'workspace', '--json', ...args),
  ) as UsageSummary;
}

const example = {
  id: 'private-request-id',
  text: 'never retain this response',
  headers: { authorization: 'private-access-token' },
  usage: {
    input_tokens: 100,
    input_tokens_details: { cached_tokens: 70 },
    output_tokens: 25,
    output_tokens_details: { reasoning_tokens: 9 },
  },
};

const recorder = (project: string) =>
  createUsageRecorder({
    project,
    task: 'review',
    provider: 'demo',
    model: 'standard-v1',
    feature: 'orders',
    adapter: responseUsage,
  });

it('captures only the supported final counters and leaves successful calls unchanged', async () => {
  const local = recorder(api);
  expect(await local.record({ id: 'private-request-id', usage: null })).toBe('unavailable');
  expect(await readUsage(api)).toEqual([]);
  const send = vi.fn().mockResolvedValue(example);
  const failed = vi.fn();
  expect(await local.run(send, failed)).toBe(example);
  expect(send).toHaveBeenCalledOnce();
  expect(failed).not.toHaveBeenCalled();
  const rows = await readUsage(api);
  expect(rows).toMatchObject([
    {
      task: 'review',
      input: 30,
      cached: 70,
      totalInput: 100,
      output: 25,
      reasoning: 9,
      model: 'standard-v1',
      provider: 'demo',
      feature: 'orders',
      bytes: null,
    },
  ]);
  const history = join(base, '.srijika-usage-v1');
  const json = await readFile(join(history, (await readdir(history))[0]!), 'utf8');
  expect(json).not.toMatch(
    /private-request|authorization|access-token|never retain|headers|prompt/,
  );
  const result = await report('--input-rate', '2', '--cached-rate', '1', '--output-rate', '8');
  expect(result.totals).toMatchObject({
    count: 1,
    costUSD: 0.00033,
    estimatedTokens: null,
    reasoning: 9,
    totalInput: 100,
  });
  expect(JSON.stringify(result)).not.toContain('requestHash');
});

it('deduplicates retries inside the writer lock and flags conflicting final measurements', async () => {
  const results = await Promise.all(Array.from({ length: 6 }, () => recorder(web).record(example)));
  expect(results.filter((status) => status === 'recorded')).toHaveLength(1);
  expect(results.filter((status) => status === 'duplicate')).toHaveLength(5);
  await expect(
    recorder(web).record({ ...example, usage: { ...example.usage, output_tokens: 40 } }),
  ).rejects.toThrow(/Conflicting/);
  expect(await recorder(api).record(example)).toBe('recorded');
  expect(await report()).toMatchObject({ duplicates: 1, totals: { count: 1, input: 30 } });
  expect(
    await recorder(root).record({ ...example, usage: { ...example.usage, input_tokens: 500 } }),
  ).toBe('recorded');
  await expect(report()).rejects.toThrow(/Conflicting/);
});

it('supports completion counters, unknown cache counts and zero-valued measurements', async () => {
  const local = recorder(web);
  await local.record({
    id: 'a',
    usage: {
      prompt_tokens: 50,
      completion_tokens: 30,
      completion_tokens_details: { reasoning_tokens: 0 },
    },
  });
  await local.record({
    id: 'b',
    usage: { prompt_tokens: 0, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 0 } },
  });
  const counts = await report('--input-rate', '1', '--cached-rate', '1', '--output-rate', '1');
  expect(counts.totals).toMatchObject({
    totalInput: 50,
    output: 30,
    reasoning: 0,
    costUSD: null,
    unpriced: 1,
  });
  expect(counts.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ input: null, cached: null, totalInput: 50, measured: true }),
      expect.objectContaining({ input: 0, cached: 0, totalInput: 0, costUSD: 0 }),
    ]),
  );
});

it('allows a custom adapter with explicit cost and does not count cached or reasoning tokens twice', async () => {
  type Reply = { key: string; reads: number; written: number };
  const adapter: UsageAdapter<Reply> = {
    measure: ({ key, reads, written }) => ({
      requestId: key,
      inputTokens: reads,
      cachedInputTokens: 10,
      outputTokens: written,
      reasoningTokens: 4,
      reportedUSD: 0.005,
    }),
  };
  const meter = createUsageRecorder({ project: api, task: 'build', provider: 'local', adapter });
  const response = await meter.run(
    () => Promise.resolve({ key: 'example', reads: 70, written: 15 }),
    () => {
      throw new Error('unexpected recording error');
    },
  );
  expect(response.written).toBe(15);
  expect((await report('--input-rate', '9', '--output-rate', '1')).totals).toMatchObject({
    input: 60,
    totalInput: 70,
    output: 15,
    cached: 10,
    reasoning: 4,
    reportedUSD: 0.005,
    estimatedCostUSD: null,
    costUSD: 0.005,
  });
});

it('rejects invalid counters, avoids retries and preserves send failures', async () => {
  const meter = recorder(api);
  await expect(meter.record({ usage: { input_tokens: 42 } })).rejects.toThrow(/stable response/);
  for (const usage of [
    { input_tokens: 0.5 },
    { input_tokens: 4, input_tokens_details: { cached_tokens: 9 } },
    { output_tokens: 3, output_tokens_details: { reasoning_tokens: 8 } },
  ])
    await expect(meter.record({ id: 'x', usage })).rejects.toThrow();
  const failed = vi.fn();
  const invalid = { id: 'x', usage: { input_tokens: -1 } };
  const send = vi.fn().mockResolvedValue(invalid);
  expect(await meter.run(send, failed)).toBe(invalid);
  expect(send).toHaveBeenCalledOnce();
  expect(failed).toHaveBeenCalledOnce();
  const error = new Error('request failed');
  await expect(meter.run(() => Promise.reject(error), failed)).rejects.toBe(error);
  expect(failed).toHaveBeenCalledOnce();
  expect(await readUsage(api)).toEqual([]);
});

it('aggregates parent, service and UI counters and filters by app, model, provider, feature or task', async () => {
  await recorder(api).record(example);
  await invoke(
    root,
    'record',
    '--task',
    'review',
    '--input',
    '6',
    '--cached',
    '2',
    '--output',
    '9',
    '--reasoning',
    '2',
    '--feature',
    'billing',
    '--provider',
    'local',
    '--model',
    'lite',
    '--cost-usd',
    '0',
  );
  await invoke(
    web,
    'record',
    '--task',
    'tests',
    '--input',
    '12',
    '--cached',
    '0',
    '--output',
    '3',
    '--model',
    'lite',
  );
  const all = await report();
  expect(all.totals).toMatchObject({
    count: 3,
    input: 48,
    totalInput: 120,
    cached: 72,
    output: 37,
    reasoning: 11,
    costUSD: null,
    reportedUSD: 0,
  });
  expect(all.byApp.map((v) => v.name)).toEqual(['@root', 'api', 'web']);
  expect(all.byModel.map((v) => [v.name, v.count])).toEqual([
    ['lite', 2],
    ['standard-v1', 1],
  ]);
  expect(all.byFeature.map((v) => v.name)).toEqual(['billing', 'orders']);
  expect(all.byProvider.map((v) => v.name)).toEqual(['demo', 'local']);
  expect(
    (
      await report(
        '--app',
        'api',
        '--task',
        'review',
        '--provider',
        'demo',
        '--feature',
        'orders',
        '--model',
        'standard-v1',
      )
    ).totals.count,
  ).toBe(1);
  expect((await report('--app', '@root')).totals.costUSD).toBe(0);
  expect((await report('--app', 'web', '--task', 'build')).totals.count).toBe(0);
  const dashboard = await invoke(root, 'show', '--scope', 'workspace', '--format', 'html');
  expect(dashboard).toContain('Workspace usage');
  expect(dashboard).toContain('Applications');
  expect(dashboard).toContain('standard-v1');
  expect(dashboard).not.toMatch(/private-request|authorization|<script|requestHash/);
  expect(await invoke(root, 'show', '--scope', 'workspace')).toContain('Application web');
  expect(await invoke(root, 'show', '--json')).not.toContain('standard-v1');
  await invoke(root, 'clear');
  expect((await report()).totals.count).toBe(2);
});

it('rejects unknown scopes, undeclared projects and unsafe labels', async () => {
  await expect(report('--app', 'other')).rejects.toThrow(/Unknown/);
  await expect(invoke(web, 'show', '--scope', 'workspace')).rejects.toThrow(/version 3/);
  await expect(invoke(web, 'show', '--app', 'api')).rejects.toThrow(/scope/);
  await expect(
    invoke(web, 'record', '--task', 'review', '--output', '1', '--model', '<script>'),
  ).rejects.toThrow(/label/);
  expect(() =>
    createUsageRecorder({
      project: web,
      task: 'tests',
      provider: '../escape',
      adapter: responseUsage,
    }),
  ).toThrow(/label/);
  await expect(
    invoke(web, 'record', '--task', 'review', '--output', '3', '--reasoning', '5'),
  ).rejects.toThrow(/counters/);
});

it('keeps a nested service and its own API separate and omits undeclared siblings', async () => {
  const service = join(root, 'service');
  const child = join(service, 'apps/api');
  await mkdir(child, { recursive: true });
  await writeFile(join(child, 'package.json'), '{}');
  await writeFile(
    join(service, 'srijika.workspace.json'),
    JSON.stringify({
      version: 2,
      packageManager: 'pnpm',
      apps: [{ id: 'api', kind: 'api', root: 'apps/api', host: 'localhost', mount: '/api' }],
    }),
  );
  await writeFile(
    join(root, 'srijika.workspace.json'),
    JSON.stringify({ version: 3, apps: [{ id: 'orders', kind: 'service', root: 'service' }] }),
  );
  await recorder(api).record(example);
  await recorder(child).record({ ...example, id: 'child' });
  await recorder(service).record({ ...example, id: 'service' });
  const all = await report();
  expect(all.totals.count).toBe(2);
  expect(all.byApp.map((row) => row.name)).toEqual(['orders', 'orders/api']);
  expect((await report('--app', 'orders/api')).totals.count).toBe(1);
});
