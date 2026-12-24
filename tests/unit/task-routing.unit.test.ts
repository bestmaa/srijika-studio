import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { WorkBudget } from '../../packages/developer-engine/src/work-budget';
import { createServiceWorkspace } from '../../packages/developer-engine/src';
import {
  createWorkPermissions,
  recommendTaskRoute,
  taskRequirements,
  taskRouteOperation,
  type TaskRoute,
  type TaskRoutingHost,
} from '../../packages/mcp-server/src';

const request = taskRequirements({
  type: 'inspect',
  scope: 'file',
  contextTokens: 512,
  required: ['structured-output'],
});
const compact: TaskRoute = {
  id: 'compact',
  runtime: 'local',
  available: true,
  contextTokens: 512,
  capabilities: ['structured-output'],
  estimate: { tokens: 600, costMicros: 0, priceSource: 'free', durationMs: 80 },
};
const large: TaskRoute = { ...compact, id: 'large', contextTokens: 4096, reasoning: ['high'] };
const remote: TaskRoute = { ...large, id: 'remote', runtime: 'remote' };
const host: TaskRoutingHost = {
  version: 1,
  current: compact.id,
  routes: [remote, large, compact],
  approvedAlternatives: [large.id],
};
const scope = { task: 'review', revision: 'rev1', root: process.cwd() };

it('negotiates only coarse metadata and declines unsupported clients', async () => {
  const input = {
    ...request,
    selector: 'private',
    path: '/private',
    prompt: 'private',
    root: scope.root,
  };
  expect(taskRequirements(input)).toEqual(request);
  expect(Object.isFrozen(request.required)).toBe(true);
  for (const extra of [
    { contextTokens: 0 },
    { maxLatencyMs: NaN },
    { required: ['private'] },
    { scope: '../' },
  ]) {
    expect(() => taskRequirements({ ...request, ...extra } as typeof request)).toThrow(
      'Invalid task requirements',
    );
  }
  expect(await recommendTaskRoute(request)).toEqual({
    status: 'unsupported',
    suggested: null,
    rejected: [],
  });
  expect(await recommendTaskRoute(request, { ...host, version: 2 as 1 })).toMatchObject({
    status: 'unsupported',
  });
  await expect(
    recommendTaskRoute(request, { ...host, routes: [compact, compact] }),
  ).rejects.toThrow('Invalid task routes');
});

it('preserves a manual choice and requires an approved alternative for unavailable routes', async () => {
  expect(
    await recommendTaskRoute(request, { ...host, current: 'large', manual: true }),
  ).toMatchObject({ suggested: 'large' });
  const offline = { ...host, routes: [{ ...compact, available: false }, large] };
  for (const policy of [{ manual: true }, { approvedAlternatives: [] }]) {
    expect(await recommendTaskRoute(request, { ...offline, ...policy })).toEqual({
      status: 'blocked',
      suggested: null,
      rejected: [{ id: 'compact', reason: 'unavailable' }],
    });
  }
  expect(await recommendTaskRoute(request, offline)).toMatchObject({ suggested: 'large' });
});

it('names missing controls and rejects guesses about capacity and latency', async () => {
  for (const [changes, reason] of [
    [{ reasoning: 'high' }, 'reasoning'],
    [{ required: ['image-input'] }, 'capability'],
    [{ contextTokens: 513 }, 'context'],
    [{ maxLatencyMs: 79 }, 'latency'],
  ] as const) {
    const result = await recommendTaskRoute({ ...request, ...changes }, host);
    expect(result.rejected[0]?.reason).toEqual(reason);
    expect(result.suggested).toBe(['reasoning', 'context'].includes(reason) ? 'large' : null);
  }
  expect(
    await recommendTaskRoute(
      { ...request, maxLatencyMs: 100 },
      {
        ...host,
        routes: [{ ...compact, estimate: {} }],
        manual: true,
      },
    ),
  ).toMatchObject({ suggested: null, rejected: [{ reason: 'latency' }] });
});

it('checks active limits against the same task and revision without spending or raising them', async () => {
  const budget: NonNullable<TaskRoutingHost['budget']> = {
    task: scope.task,
    revision: scope.revision,
    remaining: { durationMs: 80, tokens: 600, costMicros: 0 },
    unknown: [],
    enforcement: 'managed',
  };
  const before = structuredClone(budget);
  const client = { ...host, scope, manual: true, budget };
  expect(await recommendTaskRoute(request, client)).toMatchObject({ suggested: 'compact' });
  for (const [patch, reason] of [
    [{ remaining: { durationMs: 79 } }, 'budget'],
    [{ remaining: { tokens: 599 } }, 'budget'],
    [{ revision: 'rev2' }, 'stale-budget'],
    [{ task: 'other' }, 'stale-budget'],
    [{ unknown: ['costMicros'] }, 'unknown-budget'],
    [{ enforcement: 'unsupported' }, 'unsupported-budget'],
  ] as const) {
    const result = await recommendTaskRoute(request, {
      ...client,
      budget: { ...budget, ...patch } as typeof budget,
    });
    expect(result).toMatchObject({ suggested: null, rejected: [{ reason }] });
  }
  for (const estimate of [{ costMicros: 1 }, {}]) {
    expect(
      await recommendTaskRoute(request, {
        ...client,
        routes: [{ ...compact, estimate: { tokens: 600, durationMs: 80, ...estimate } }],
      }),
    ).toMatchObject({ suggested: null });
  }
  expect(budget).toEqual(before);
});

it('honors existing reservations and requires a price source under a cost cap', async () => {
  const ledger = new WorkBudget({
    root: scope.root,
    revision: scope.revision,
    project: { tokens: 600, costMicros: 100 },
    enforcement: 'managed',
  });
  const advise = (route: TaskRoute) =>
    recommendTaskRoute(request, {
      ...host,
      manual: true,
      routes: [route],
      scope,
      budget: ledger.snapshot(scope.task),
    });
  expect((await advise(compact)).suggested).toBe('compact');
  expect(
    (await advise({ ...compact, estimate: { tokens: 600, costMicros: 0 } })).rejected[0]?.reason,
  ).toBe('unknown-budget');
  expect(
    (await advise({ ...compact, estimate: { tokens: 600, costMicros: 101, priceSource: 'quote' } }))
      .rejected[0]?.reason,
  ).toBe('budget');
  const hold = ledger.reserve(scope, { tokens: 1, costMicros: 0, priceSource: 'free' });
  if (!hold.allowed) throw new Error('Missing reservation');
  expect((await advise(compact)).rejected[0]?.reason).toBe('budget');
  ledger.cancel(hold.id);
  expect((await advise(compact)).suggested).toBe('compact');
});

it('requires explicit remote fallback consent bound to request, destination, revision and paths', async () => {
  let revision = scope.revision;
  const boundary = createWorkPermissions({ currentRevision: () => revision });
  const paths = ['package.json'];
  const operation = taskRouteOperation(request, remote.id, scope, paths);
  boundary.grant({ scope, capability: 'network', paths, destinations: ['remote', 'other'] });
  await expect(boundary.approve(operation)).rejects.toThrow('path-denied');
  boundary.grant({ scope, capability: 'read', paths: ['.'] });
  const approval = await boundary.approve(operation);
  const client = {
    ...host,
    current: 'offline',
    scope,
    approvedAlternatives: ['remote'],
    remote: { boundary, paths, approval },
  };
  for (const policy of [{}, { localOnly: true }]) {
    const result = await recommendTaskRoute(request, { ...client, ...policy });
    expect(result.suggested).toBeNull();
    expect(result.rejected[1]?.reason).toEqual('local-only');
  }
  const allowed = { ...client, localOnly: false };
  const result = await recommendTaskRoute(request, allowed);
  expect(result).toEqual({
    status: 'recommended',
    suggested: 'remote',
    rejected: [{ id: 'offline', reason: 'unavailable' }],
  });
  expect(boundary.audit()).toEqual([]);
  for (const change of [
    { remote: { boundary, paths: [], approval } },
    { remote: { boundary, paths, approval: '' } },
    { approvedAlternatives: ['other'], routes: [{ ...remote, id: 'other' }] },
  ])
    expect((await recommendTaskRoute(request, { ...allowed, ...change })).rejected[1]?.reason).toBe(
      'consent',
    );
  expect(
    (await recommendTaskRoute({ ...request, contextTokens: 513 }, allowed)).suggested,
  ).toBeNull();
  await boundary.execute({ ...operation, approval }, () => {});
  expect((await recommendTaskRoute(request, allowed)).suggested).toBeNull();
  allowed.remote.approval = await boundary.approve(operation);
  revision = 'rev2';
  expect((await recommendTaskRoute(request, allowed)).suggested).toBeNull();
});

it('runs the same reviewed CLI tasks offline with a fixed profile and optional client advice', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'task-routing-')));
  const root = join(parent, 'project');
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline'));
  try {
    await createServiceWorkspace(root, 'sqlite', ['seller']);
    const compare = process.env['SRIJIKA_ROUTING_BENCHMARK'] === '1';
    const samples = { fixed: [] as number[], advised: [] as number[] };
    const bytes = { fixed: 0, advised: 0 };
    const reviewed = [
      { selector: 'orders', line: 2, tokens: 512 },
      { selector: 'orders/field/note', line: 3, tokens: 4096 },
    ];
    for (let round = compare ? -1 : 0; round < (compare ? 10 : 1); round++) {
      const modes = ['fixed', 'advised'] as const;
      for (const mode of round % 2 ? [...modes].reverse() : modes) {
        for (const { selector, line, tokens } of reviewed) {
          const start = performance.now();
          const selected =
            mode === 'fixed'
              ? 'large'
              : (await recommendTaskRoute({ ...request, contextTokens: tokens }, host)).suggested;
          const capacity = selected === 'large' ? large.contextTokens : compact.contextTokens;
          await runSrijikaCli([
            'task',
            selector,
            '--tokens',
            String(capacity),
            '--project',
            root,
            '--json',
          ]);
          const elapsed = performance.now() - start;
          const text = String(output.mock.lastCall?.[0]);
          output.mockClear();
          expect(selected).toBe(mode === 'fixed' || line === 3 ? 'large' : 'compact');
          const page = JSON.parse(text) as { items: { id?: string }[] };
          expect(page.items.some((item) => item.id === 'orders/client/create')).toBe(true);
          expect(page).toMatchObject({
            target: { id: selector, line, file: 'apps/api/src/features/orders/orders.resource.ts' },
            verification: 'full-suite',
            ...(line === 3 && { nextOffset: null }),
          });
          if (round >= 0) {
            samples[mode].push(elapsed);
            bytes[mode] += Buffer.byteLength(text);
          }
        }
      }
    }
    expect(network).not.toHaveBeenCalled();
    if (compare) {
      for (const mode of ['fixed', 'advised'] as const) {
        const times = samples[mode].sort((a, b) => a - b);
        console.info({
          mode,
          completed: times.length,
          bytes: bytes[mode],
          providerCostMicros: null,
          medianMs: (times[9]! + times[10]!) / 2,
          p95Ms: times[18],
        });
      }
    }
  } finally {
    network.mockRestore();
    output.mockRestore();
    await rm(parent, { recursive: true, force: true });
  }
}, 30_000);
