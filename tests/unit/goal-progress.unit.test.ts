import { mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createGoals,
  checkpointGoal,
  goalProgress,
  goalSnapshot,
  createWorkPermissions,
  type GoalProgressHost,
} from '../../packages/developer-engine/src';
import { WorkBudget } from '../../packages/developer-engine/src/work-budget';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { writeSrijikaProject } from '../../packages/project-scaffold/src';
import {
  createSrijikaMcpServer,
  type SrijikaMcpServerOptions,
} from '../../packages/mcp-server/src';
import { serverArguments } from '../../packages/mcp-server/src/profiles';

let home: string, root: string, revision: string;
const api = {
  id: 'api',
  title: 'Prepare resource',
  criteria: ['Boundary tested', 'Manual review'],
};
const proof = ['run-14', 'review-15'];
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'progress-')));
  vi.stubEnv('XDG_STATE_HOME', home);
  root = join(home, 'app');
  await writeSrijikaProject(root, { projectName: 'review-orders', displayName: 'Orders' });
  revision = (await goalSnapshot(root)).revision;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});
async function verify() {
  await checkpointGoal(root, 'api', { action: 'start', revision });
  await checkpointGoal(root, 'api', { action: 'verify', revision, evidence: proof });
}
async function split() {
  await createGoals(root, [
    api,
    { id: 'ui', title: 'Call resource', criteria: ['Build', 'Manual review'], dependsOn: ['api'] },
    { id: 'release', title: 'Verify release', criteria: ['Gate'], dependsOn: ['ui'] },
    { id: 'legacy', title: 'Remove legacy', criteria: ['Clean'], dependsOn: ['api'] },
    { id: 'device', title: 'Check layout', criteria: ['Layout'], requires: ['device'] },
    { id: 'redo', title: 'Check styles', criteria: ['Render'], retries: 1 },
  ]);
  await checkpointGoal(root, 'ui', { action: 'start', revision });
  await verify();
  await checkpointGoal(root, 'legacy', { action: 'cancel', revision });
  await checkpointGoal(root, 'device', { action: 'start', revision });
  await checkpointGoal(root, 'redo', { action: 'start', revision });
  await checkpointGoal(root, 'redo', { action: 'fail', revision });
}

it('counts each goal criterion once across dependencies, retries, and cancellation', async () => {
  await split();
  const report = await goalProgress(root);
  expect(report.totals).toEqual({
    goals: 6,
    criteria: 8,
    verified: 2,
    manual: 2,
    tested: 0,
    remaining: 5,
    cancelled: 1,
    stale: 0,
  });
  expect(report.remainingDurationMs).toBeNull();
  expect(report.goals).toMatchObject([
    {
      id: 'api',
      criteria: ['manual', 'manual'],
      lastVerifiedRevision: revision,
      next: 'none',
      consumed: null,
    },
    { id: 'ui', blockedBy: [], next: 'resume' },
    { id: 'release', dependencies: ['ui'], next: 'resolve-dependencies' },
    { id: 'legacy', criteria: ['cancelled'], next: 'none' },
    { id: 'device', blockedBy: ['device'], next: 'resolve-requirements' },
    { id: 'redo', state: 'failed', failures: 1, next: 'resume' },
  ]);
  await checkpointGoal(root, 'redo', { action: 'resume', revision });
  await checkpointGoal(root, 'redo', { action: 'fail', revision });
  const subset = await goalProgress(root, { ids: ['redo', 'api', 'api'] });
  expect(subset.totals).toMatchObject({ goals: 2, criteria: 3, verified: 2, remaining: 1 });
  expect(subset.goals[1]).toMatchObject({
    next: 'review-retries',
    failures: 2,
    blockedBy: ['retries'],
  });
  expect(JSON.stringify(subset)).not.toContain(proof[0]);
});

it('revokes stale completion, keeps a revision pointer, and rejects old pages', async () => {
  await split();
  const first = await goalProgress(root, { limit: 1 });
  expect(first.nextOffset).toBe(1);
  await expect(goalProgress(root, { offset: 1 })).rejects.toThrow(/page/);
  expect(
    (await goalProgress(root, { offset: 1, pageRevision: first.pageRevision })).goals,
  ).toHaveLength(5);
  await checkpointGoal(root, 'ui', { action: 'resume', revision });
  await expect(goalProgress(root, { offset: 1, pageRevision: first.pageRevision })).rejects.toThrow(
    /stale/,
  );
  await writeFile(join(root, 'src/added.ts'), 'export const a=1;');
  const stale = await goalProgress(root);
  expect(stale.totals).toMatchObject({
    criteria: 8,
    verified: 0,
    remaining: 7,
    stale: 2,
    cancelled: 1,
  });
  expect(stale.goals[0]).toMatchObject({
    lastVerifiedRevision: revision,
    next: 'revalidate',
    criteria: ['stale', 'stale'],
  });
  await checkpointGoal(root, 'api', { action: 'revalidate', revision: stale.revision });
  expect((await goalProgress(root)).goals[0]).toMatchObject({
    lastVerifiedRevision: revision,
    next: 'start',
    criteria: ['remaining', 'remaining'],
  });
});

it('requires an explicit current proof match per tested criterion and uses only scoped receipts', async () => {
  await createGoals(root, [api]);
  await verify();
  const ledger = new WorkBudget({ root, revision, enforcement: 'managed' });
  const scope = { task: 'api', root, revision };
  const hold = ledger.reserve(scope, { durationMs: 150, tokens: 200 });
  if (!hold.allowed) throw new Error('Missing reservation');
  ledger.start(hold.id);
  ledger.settle(hold.id, { durationMs: 111, tokens: 140, costMicros: 9, priceSource: 'receipt' });
  const report = {
    status: 'verified',
    mode: 'selected',
    revision: '1'.repeat(64),
    checkoutRevision: revision,
    tree: '2'.repeat(40),
    checks: 8,
  } as const;
  const matches = [
    { criterion: 'Boundary tested', proof: 'run-14' },
    { criterion: 'Manual review', proof: 'wrong' },
  ];
  const host: GoalProgressHost = {
    budget: ({ task }) => ledger.snapshot(task),
    integration: () => ({ report, matches }),
  };
  const result = await goalProgress(root, {}, host);
  expect(result.totals).toMatchObject({ manual: 1, tested: 1, verified: 2 });
  expect(result.goals[0]).toMatchObject({
    criteria: ['tested', 'manual'],
    integration: { revision: report.revision, tree: report.tree, checks: 8, positions: [1] },
    consumed: { receipts: 1, durationMs: 111, tokens: 140, costMicros: 9 },
  });
  for (const patch of [
    { status: 'preview' },
    { status: 'failed' },
    { checkoutRevision: '' },
    { checks: 0 },
  ] as const) {
    const changed = await goalProgress(
      root,
      {},
      {
        integration: () => ({ report: { ...report, ...patch }, matches }),
        budget: () => ledger.snapshot('other'),
      },
    );
    expect(changed.goals[0]).toMatchObject({
      consumed: null,
      criteria: ['manual', 'manual'],
      integration: null,
    });
  }
});

const name = 'srijika_goal_progress';
async function connect(options: SrijikaMcpServerOptions) {
  const client = new Client({ name: 'progress', version: '1' });
  const server = createSrijikaMcpServer({ profile: 'queries', projectRoot: root, ...options });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  await Promise.all([server.connect(host), client.connect(caller)]);
  const listed = (await client.listTools()).tools.find((tool) => tool.name === name);
  return {
    listed,
    call: (args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args }),
  };
}

it('matches CLI and opt-in read-only queries without writing state or exposing proof text', async () => {
  await split();
  const before = await readdir(home, { recursive: true });
  expect(() => serverArguments(['--query-goals'])).toThrow(/queries/);
  expect((await connect({})).listed).toBeUndefined();
  const client = await connect(serverArguments(['--profile', 'queries', '--query-goals']));
  expect(client.listed?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runSrijikaCli([
    'goals',
    'progress',
    'api',
    'ui',
    '--limit',
    '1',
    '--project',
    root,
    '--json',
  ]);
  const result = await client.call({ ids: ['api', 'ui'], limit: 1 });
  expect(result.structuredContent).toEqual({
    result: JSON.parse(String(log.mock.lastCall?.[0])) as unknown,
  });
  expect(JSON.stringify(result)).not.toContain('Boundary tested');
  expect((await client.call({ limit: 33 })).isError).toBe(true);
  expect((await client.call({ report: { status: 'verified' } })).isError).toBe(true);
  expect(await readdir(home, { recursive: true })).toEqual(before);
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: ['run-14'] }),
  );
  expect((await client.call({ ids: ['api'] })).isError).toBe(true);
});

it('enforces scoped task, project read grants, and private dependencies', async () => {
  await split();
  const scope = { root, revision, task: 'release' };
  const boundary = createWorkPermissions({ currentRevision: () => revision });
  const client = await connect({ queryGoals: true, workSession: { scope: () => scope, boundary } });
  expect((await client.call()).isError).toBe(true);
  boundary.grant({ scope, capability: 'read', paths: ['src'] });
  expect((await client.call()).isError).toBe(true);
  boundary.grant({ scope, capability: 'read', paths: ['.'] });
  const result = await client.call();
  expect(result.structuredContent).toMatchObject({
    result: {
      totals: { goals: 1 },
      goals: [
        { id: 'release', dependencies: [], withheldDependency: true, blockedBy: ['dependency'] },
      ],
    },
  });
  expect((await client.call({ ids: ['ui'] })).isError).toBe(true);
  expect(JSON.stringify(result)).not.toContain('"ui"');
});

it('bounds long histories with stable totals across pages', async () => {
  const measure = process.env['SRIJIKA_PROGRESS_BENCHMARK'] === '1';
  const goals = Array.from({ length: 32 }, (_, i) => ({ ...api, id: 'task' + i }));
  await createGoals(root, goals);
  if (measure) {
    for (const { id } of goals) {
      await checkpointGoal(root, id, { action: 'start', revision });
      for (let i = 0; i < 7; i++)
        await checkpointGoal(root, id, { action: 'checkpoint', step: 'Part ' + i, revision });
    }
    expect((await goalSnapshot(root)).sequence).toEqual(257);
  }
  const first = await goalProgress(root, { limit: 32 });
  expect(first.totals).toMatchObject({ goals: 32, criteria: 64, remaining: 64 });
  expect(size(first)).toBeLessThanOrEqual(8192);
  expect(first.nextOffset).toBeGreaterThan(0);
  const next = await goalProgress(root, {
    limit: 32,
    offset: first.nextOffset!,
    pageRevision: first.pageRevision,
  });
  expect(first.goals.length + next.goals.length).toBe(32);
  expect(next.totals).toEqual(first.totals);
  if (measure) {
    const times = [];
    for (let i = 0; i < 10; i++) {
      const start = performance.now();
      const current = await goalProgress(root, { limit: 32 });
      times.push(performance.now() - start);
      expect(current).toEqual(first);
    }
    times.sort((a, b) => a - b);
    console.info({
      bytes: size(first),
      nextBytes: size(next),
      rows: first.goals.length,
      medianMs: (times[4]! + times[5]!) / 2,
      maxMs: times[9],
    });
  }
}, 240_000);
