import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi, onTestFinished } from 'vitest';
import {
  previewProductWork,
  runProductWork,
  productWorkStatus,
  cancelProductWork,
  type StarterHost,
} from '@srijika/developer-engine';
import { createBlueprint, previewBlueprint } from '../src/blueprint-create.js';
import { runSrijikaCli } from '../src/cli.js';
const host: StarterHost = { version: 'trial', preview: previewBlueprint, create: createBlueprint };
const game = { version: 1, project: 'new', blueprint: 'game' };
const existing = { version: 1, project: 'existing' };
async function fixture() {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'work-review-')));
  const project = join(folder, 'harbor');
  await mkdir(join(folder, 'state'));
  vi.stubEnv('XDG_STATE_HOME', join(folder, 'state'));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(folder, { recursive: true, force: true });
  });
  const plan = await previewProductWork(project, game, host);
  return { folder, project, plan, create: () => runProductWork(project, game, host, plan.planId) };
}

it('requires the exact goal and starter and reuses complete evidence only for identical files', async () => {
  const { project, plan, create } = await fixture();
  await expect(
    runProductWork(project, { ...game, mode: 'deep' }, host, plan.planId),
  ).rejects.toThrow(/stale/);
  const first = await create();
  expect(first.checkpoint.state).toBe('completed');
  expect(first.proofs['verify']).toMatchObject({ ok: true, scope: 'full', testsExecuted: false });
  expect(first.contextTokens).toBeGreaterThan(0);
  expect(await create()).toMatchObject({ reused: true, contextTokens: 0 });
  await writeFile(join(project, 'public/levels.json'), '[]');
  expect(await productWorkStatus(project)).toMatchObject({ stale: true });
  await expect(create()).rejects.toThrow(/exists|stale/);
}, 45000);

it('admits only one writer, cancels between tasks and resumes without a second creation', async () => {
  const { project, plan, create } = await fixture();
  let admit!: () => void, resume!: () => void;
  const admitted = new Promise<void>((resolve) => {
    admit = resolve;
  });
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const slow = {
    ...host,
    create: async (...args: Parameters<StarterHost['create']>) => {
      admit();
      await paused;
      return createBlueprint(...args);
    },
  };
  const owner = runProductWork(project, game, slow, plan.planId);
  await admitted;
  try {
    await expect(create()).rejects.toThrow(/progress|writer/);
    await expect(cancelProductWork(project, 'wrong')).rejects.toThrow(/active/);
    expect((await cancelProductWork(project, plan.planId)).state).toBe('stopping');
  } finally {
    resume();
  }
  const partial = await owner;
  expect(partial.checkpoint.state).toBe('cancelled');
  expect(partial.checkpoint.completed.map((h) => h.id)).toEqual(['create']);
  const resumed = await create();
  expect(resumed.checkpoint.completed.map((h) => h.id)).toEqual(['create', 'verify']);
  expect(resumed.checkpoint.state).toBe('completed');
}, 45000);

it('pauses unresolved dependencies, limits parallel reads and checks pinned starter modules', async () => {
  const { project } = await fixture();
  const goal = {
    ...game,
    blueprint: 'restaurant',
    requirements: [
      { id: 'login', capability: 'auth' },
      { id: 'screen', capability: 'inspect' },
      { id: 'gateway', capability: 'project-specific' },
    ],
  };
  const plan = await previewProductWork(project, goal, host);
  const result = await runProductWork(project, goal, host, plan.planId, { jobs: 2 });
  expect(result.checkpoint).toMatchObject({ state: 'paused', peak: 2 });
  expect(result.checkpoint.pending).toEqual(['req-gateway', 'verify']);
  expect(result.checkpoint.completed).toHaveLength(3);
}, 60000);

it('rejects executable input and failed prerequisites and reviews a bounded repair', async () => {
  const { project, create } = await fixture();
  await expect(
    previewProductWork(project, { ...game, script: 'echo ignored' }, host),
  ).rejects.toThrow();
  await create();
  const f = join(project, 'public/src/features/trail/session.js');
  const source = await readFile(f, 'utf8');
  await writeFile(f, source.replace('./rules.js', './rules'));
  const bad = await previewProductWork(project, existing, host);
  await expect(runProductWork(project, existing, host, bad.planId)).rejects.toThrow(
    /Checks failed/,
  );
  expect(await productWorkStatus(project)).toMatchObject({
    state: 'failed',
    pending: ['inspect'],
    completed: [],
  });
  const fix = { ...existing, requirements: [{ id: 'imports', capability: 'repair' }] };
  const pending = await previewProductWork(project, fix, host);
  expect(pending.repair?.diff).toContain('./rules.js');
  const repaired = await runProductWork(project, fix, host, pending.planId);
  expect(repaired.checkpoint.state).toBe('completed');
  expect(await readFile(f, 'utf8')).toBe(source);
}, 45000);

it('rejects out-of-range job counts, recovers a stopped starter and propagates missing approval', async () => {
  const { project, plan, create } = await fixture();
  await expect(runProductWork(project, game, host, plan.planId, { jobs: 9 })).rejects.toThrow(
    /jobs/,
  );
  await expect(runProductWork(project, game, host, '')).rejects.toThrow(/approve/);
  const control = new AbortController();
  control.abort();
  expect(
    (await runProductWork(project, game, host, plan.planId, { signal: control.signal })).checkpoint
      .state,
  ).toBe('cancelled');
  const failed = { ...host, create: () => Promise.reject(new Error('interrupted build')) };
  await expect(runProductWork(project, game, failed, plan.planId)).rejects.toThrow(/interrupted/);
  expect((await create()).checkpoint.state).toBe('completed');
}, 45000);

it('previews, executes and inspects a new project from the CLI without running package scripts', async () => {
  const { folder, project } = await fixture();
  const path = join(folder, 'goal.json');
  await writeFile(path, JSON.stringify(game));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const run = async (...args: string[]) => {
    log.mockClear();
    expect(await runSrijikaCli(['work', ...args, '--project', project, '--json'])).toBe(0);
    return JSON.parse(String(log.mock.lastCall?.[0])) as { planId: string; state: string };
  };
  const plan = await run('plan', path);
  await run('run', path, '--apply', plan.planId, '--jobs', '1');
  expect((await run('status')).state).toBe('completed');
}, 45000);

it('preserves a created checkout after an interrupted receipt and detects edits in nested build owners', async () => {
  const { project, plan, create } = await fixture();
  const broken = {
    ...host,
    create: async (...args: Parameters<StarterHost['create']>) => {
      await createBlueprint(...args);
      throw new Error('Lost receipt');
    },
  };
  await expect(runProductWork(project, game, broken, plan.planId)).rejects.toThrow(/Lost receipt/);
  await expect(create()).rejects.toThrow(/existing/);
  const review = await previewProductWork(project, existing, host);
  await runProductWork(project, existing, host, review.planId);
  const nested = join(project, 'public/src/features/build');
  await mkdir(nested, { recursive: true });
  await writeFile(join(nested, 'step.js'), 'export const bad = ;');
  await expect(runProductWork(project, existing, host, review.planId)).rejects.toThrow(/stale/);
}, 45000);
