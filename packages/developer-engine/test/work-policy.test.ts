import {
  mkdtemp,
  mkdir,
  realpath,
  readdir,
  readFile,
  rm,
  writeFile,
  rename,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect, onTestFinished, vi } from 'vitest';
import { taskRequirements } from '../src/task-routing.js';
import {
  openWorkPolicy,
  workPolicy,
  type WorkPolicyOptions,
  type WorkPolicyStore,
  type PolicyRequest,
} from '../src/work-policy/index.js';

async function setup() {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'work-limits-')));
  const root = join(folder, 'checkout');
  const storage = join(folder, 'private');
  await mkdir(root);
  await mkdir(storage);
  vi.stubEnv('XDG_STATE_HOME', storage);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true, force: true });
  });
  const options: WorkPolicyOptions = {
    mode: 'balanced',
    root,
    revision: 'confidential-revision',
    enforcement: 'managed',
  };
  return { folder, root, storage, options };
}

const local = { tokens: 0, costMicros: 0, priceSource: 'free' } as const;
const request: PolicyRequest = {
  task: 'confidential-task',
  operation: 'inspect',
  contextTokens: 30,
  estimate: local,
};
async function admitted(store: WorkPolicyStore, input = request) {
  const result = await store.reserve(input);
  if (!result.allowed) throw new Error(result.reason);
  return result.id;
}

it('applies mode depth and operation boundaries before touching persistent state', async () => {
  const { root, storage, options } = await setup();
  const inactive = await openWorkPolicy({ ...options, enforcement: 'unsupported' });
  expect(await inactive.reserve(request)).toMatchObject({ allowed: false, reason: 'unsupported' });
  const expected = [
    ['economy', 1, 2048],
    ['balanced', 2, 8192],
    ['deep', 3, 32768],
  ] as const;
  for (const [mode, depth, contextTokens] of expected) {
    const store = await openWorkPolicy({ ...options, mode });
    expect(workPolicy(mode)).toMatchObject({ depth, contextTokens });
    expect(await store.reserve({ ...request, operation: 'manual', approved: true })).toEqual({
      allowed: false,
      reason: 'operation',
    });
    expect(await store.reserve({ ...request, operation: 'create' })).toMatchObject({
      allowed: false,
      reason: 'approval-required',
    });
    expect(await store.reserve({ ...request, contextTokens: contextTokens + 1 })).toMatchObject({
      allowed: false,
      reason: 'context',
    });
    expect((await store.reserve({ ...request, operation: 'repair' })).allowed).toBe(false);
  }
  expect(await readdir(storage)).toEqual([]);
  for (const [mode] of expected) {
    const store = await openWorkPolicy({ ...options, mode });
    for (const operation of ['inspect', 'verify', 'create', 'repair'] as const) {
      const result = await store.reserve({ ...request, operation, approved: true });
      expect(result.allowed).toBe(mode !== 'economy' || operation !== 'repair');
      if (result.allowed) await store.cancel(result.id);
    }
  }
  expect(await readdir(root)).toEqual([]);
});

it('shares task and project limits across concurrent handles, cancellation and restart', async () => {
  const { options } = await setup();
  const caps = {
    ...options,
    project: { tokens: 90, contextTokens: 200 },
    tasks: { review: { tokens: 60 } },
  };
  const first = await openWorkPolicy(caps),
    second = await openWorkPolicy(caps);
  const review = { ...request, task: 'review', estimate: { tokens: 35 } };
  const claims = await Promise.all(
    [first, second, first, second].map((store) => store.reserve(review)),
  );
  expect(claims.filter((item) => item.allowed)).toHaveLength(1);
  const winner = claims.find((item) => item.allowed)!;
  expect((await first.snapshot('review')).remaining.tokens).toBe(25);
  const other = await admitted(second, { ...review, task: 'orders', estimate: { tokens: 55 } });
  expect((await first.snapshot('orders')).remaining.tokens).toBe(0);
  expect((await first.reserve({ ...review, task: 'more' })).allowed).toBe(false);
  const restart = await openWorkPolicy(options);
  expect((await restart.snapshot('orders')).outstanding).toEqual([
    { id: other, operation: 'inspect', started: false },
  ]);
  await restart.cancel(other);
  await restart.start(winner.id);
  await first.finish(winner.id, { tokens: 20 });
  const snapshot = await second.snapshot('review');
  expect(snapshot.measured.tokens).toBe(20);
  expect(snapshot.estimated.tokens).toBe(35);
  expect(snapshot.reserved.tokens).toBe(0);
  expect(snapshot.remaining.tokens).toBe(40);
  expect(snapshot.context.remaining).toBe(170);
  await expect(openWorkPolicy({ ...options, project: { tokens: 200 } })).rejects.toThrow(
    'limits changed',
  );
  await expect(first.finish(winner.id, { tokens: 20 })).rejects.toThrow();
  const updated = await openWorkPolicy({ ...options, revision: 'next' });
  expect((await updated.snapshot('orders')).remaining.tokens).toBe(70);
});

it('accounts for local context once, independently of provider charges', async () => {
  const { options } = await setup();
  const store = await openWorkPolicy({
    ...options,
    project: { tokens: 0, costMicros: 0, contextTokens: 60 },
  });
  for (let i = 0; i < 2; i++) {
    const id = await admitted(store);
    await store.start(id);
    expect(await store.finish(id, { ...local, durationMs: 5 })).toEqual({ usage: 'none' });
  }
  expect(await store.reserve(request)).toEqual({ allowed: false, reason: 'context' });
  const state = await store.snapshot(request.task);
  expect(state.context).toMatchObject({ estimated: 60, reserved: 0, remaining: 0 });
  expect(state.measured).toEqual({ tokens: 0, costMicros: 0, durationMs: 10 });
});

it('keeps spent or missing usage after a started cancellation until reconciled', async () => {
  const { options } = await setup();
  const store = await openWorkPolicy({ ...options, project: { tokens: 80 } });
  const id = await admitted(store, { ...request, estimate: { tokens: 50 } });
  const updated = await openWorkPolicy({ ...options, revision: 'different' });
  await expect(updated.start(id)).rejects.toThrow('scope changed');
  await store.start(id);
  await updated.cancel(id, { durationMs: 100 });
  expect(await updated.reserve(request)).toMatchObject({
    allowed: false,
    reason: 'unknown',
    unit: 'tokens',
  });
  await store.reconcile(id, { tokens: 32 });
  expect((await updated.snapshot(request.task)).remaining.tokens).toBe(48);
  await expect(updated.reconcile(id, { tokens: 31 })).rejects.toThrow();
});

it('recommends only eligible optional routes and charges the selected bound', async () => {
  const { options } = await setup();
  const store = await openWorkPolicy({ ...options, project: { tokens: 60, costMicros: 10 } });
  const routing: NonNullable<PolicyRequest['routing']> = {
    requirements: taskRequirements({
      type: 'inspect',
      scope: 'file',
      contextTokens: 20,
      required: ['text'],
    }),
    host: {
      version: 1,
      current: 'external',
      approvedAlternatives: ['unknown', 'large', 'fallback'],
      routes: ['external', 'unknown', 'large', 'fallback'].map((id) => ({
        id,
        available: true,
        runtime: id === 'external' ? 'remote' : 'local',
        capabilities: ['text'],
        contextTokens: 100,
        estimate:
          id === 'unknown'
            ? {}
            : { tokens: id === 'large' ? 65 : 40, costMicros: 5, priceSource: 'quote' },
      })),
    },
  };
  expect(
    await store.reserve({
      ...request,
      routing: { ...routing, host: { ...routing.host, manual: true } },
    }),
  ).toEqual({ allowed: false, reason: 'routing' });
  const accepted = await store.reserve({ ...request, routing });
  expect(accepted).toMatchObject({ allowed: true, route: 'fallback' });
  expect((await store.snapshot(request.task)).remaining).toMatchObject({
    tokens: 20,
    costMicros: 5,
  });
});

it('records supported usage privately and leaves unavailable counters unknown', async () => {
  const { storage, root, options } = await setup();
  const store = await openWorkPolicy({ ...options, project: { tokens: 50, costMicros: 80 } });
  const input = {
    ...request,
    estimate: { tokens: 30, costMicros: 40, priceSource: 'quote' as const },
  };
  const id = await admitted(store, input);
  await store.start(id);
  const provider = {
    provider: 'local',
    task: 'context' as const,
    response: { prompt: 'sensitive request', path: root },
    adapter: {
      measure: () => ({
        requestId: 'sensitive-id',
        inputTokens: 11,
        cachedInputTokens: 4,
        outputTokens: 9,
        reasoningTokens: 3,
        reportedUSD: 0.00002,
      }),
    },
  };
  expect(await store.finish(id, { durationMs: 7 }, provider)).toEqual({ usage: 'recorded' });
  const snapshot = await store.snapshot(request.task);
  expect(snapshot.measured).toEqual({ tokens: 20, costMicros: 20, durationMs: 7 });
  expect(snapshot.remaining).toMatchObject({ tokens: 30, costMicros: 60 });
  const retry = await admitted(store, input);
  await store.start(retry);
  await expect(store.finish(retry, {}, provider)).rejects.toThrow('already accounted');
  expect(
    await store.finish(
      retry,
      { durationMs: 1, tokens: 0 },
      { provider: 'local', task: 'context', response: {} },
    ),
  ).toEqual({ usage: 'unavailable' });
  expect((await store.snapshot(request.task)).measured.tokens).toBeNull();
  const files = await readdir(storage, { recursive: true, withFileTypes: true });
  const data = await Promise.all(
    files
      .filter((row) => row.isFile())
      .map((row) => readFile(join(row.parentPath, row.name), 'utf8')),
  );
  for (const item of [root, request.task, options.revision, 'sensitive request', 'sensitive-id'])
    expect(data.join('')).not.toContain(item);
  expect(data.join('')).toContain('"cached":4');
});

it('stops on a replaced checkout or malformed checkpoint', async () => {
  const { options, storage, folder, root } = await setup();
  const store = await openWorkPolicy(options);
  await admitted(store);
  const [checkpoint] = (await readdir(storage, { recursive: true })).filter((file) =>
    file.endsWith('.json'),
  );
  await writeFile(join(storage, checkpoint!), '{}');
  await expect(store.snapshot(request.task)).rejects.toThrow('Invalid task history');
  await rename(root, join(folder, 'old'));
  await mkdir(root);
  await expect(store.reserve(request)).rejects.toThrow('checkout changed');
});
