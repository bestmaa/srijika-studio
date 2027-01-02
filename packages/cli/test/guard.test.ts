import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { planProductBlueprint } from '@srijika/developer-engine';
import { writeBrowserBlueprint } from '../src/blueprint-browser/index.js';
import { runSrijikaCli } from '../src/cli.js';
import { watchGuard } from '../src/guard-watch.js';

async function fixture() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'guard-work-')));
  const root = join(base, 'shop');
  const state = join(base, 'state');
  await mkdir(state);
  vi.stubEnv('XDG_STATE_HOME', state);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  });
  await writeBrowserBlueprint(
    root,
    'shop',
    planProductBlueprint({ version: 1, id: 'game', engine: 'vanilla' }),
  );
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const run = async (code: number, ...args: string[]) => {
    log.mockClear();
    expect(await runSrijikaCli(['guard', ...args, '--project', root, '--json'])).toBe(code);
    return JSON.parse(String(log.mock.lastCall?.[0])) as {
      planId: string;
      allowed: boolean;
      verified: boolean;
      passed: boolean;
      stale: boolean;
      decisions: string[];
    };
  };
  return { root, run };
}

it('executes the approved starter tests and refuses stale or affected-only completion', async () => {
  const { root, run } = await fixture();
  expect(await run(0, 'finish')).toMatchObject({ verified: false, skipped: true });
  await run(0, 'init', '--mode', 'strict');
  await run(1, 'finish');
  const plan = await run(0, 'plan');
  await run(1, 'finish');
  await run(0, 'verify', '--apply', plan.planId);
  expect((await run(0, 'finish', '--strict')).verified).toBe(true);
  await run(0, 'remember', '--note', 'Keep transitions in the owning level.');
  expect((await run(0, 'memory')).decisions).toHaveLength(1);
  const changed = 'public/src/features/trail/session.js';
  const file = join(root, changed);
  const source = await readFile(file, 'utf8');
  await writeFile(file, source + '\n');
  expect((await run(1, 'finish')).stale).toBe(true);
  await expect(
    runSrijikaCli(['guard', 'verify', '--apply', plan.planId, '--project', root]),
  ).rejects.toThrow(/stale/);
  const preview = await run(0, 'plan', '--changed', changed);
  await run(0, 'verify', '--changed', changed, '--apply', preview.planId);
  await run(1, 'finish');
  await writeFile(join(root, 'bad.js'), 'export const unowned = true;');
  expect((await run(1, 'check')).passed).toBe(false);
  await run(1, 'finish');
}, 45000);

it('never treats a syntax check as a passing test, including with a forced strict policy', async () => {
  const { root, run } = await fixture();
  await run(0, 'init', '--mode', 'balanced');
  const plan = await run(0, 'plan');
  await run(0, 'verify', '--apply', plan.planId);
  await run(0, 'finish');
  await run(1, 'finish', '--strict');
  await writeFile(
    join(root, 'tests', 'failure.test.mjs'),
    "import test from 'node:test';\ntest('failure',()=>{ throw new Error('failed'); });\n",
  );
  const fail = await run(0, 'plan', '--strict');
  expect((await run(1, 'verify', '--strict', '--apply', fail.planId)).passed).toBe(false);
  await run(1, 'finish', '--strict');
  await expect(runSrijikaCli(['guard', 'finish', '--strict', '--strict'])).rejects.toThrow(
    /Duplicate/,
  );
}, 30000);

it('emits live read-only diagnostics when an unowned script appears', async () => {
  const { root, run } = await fixture();
  await run(0, 'init', '--mode', 'observe');
  const control = new AbortController();
  const results: object[] = [];
  const live = watchGuard(root, {}, control.signal, (r) => results.push(r));
  try {
    await vi.waitFor(() => expect(results).toHaveLength(1), { timeout: 6000 });
    expect(results[0]).toMatchObject({ passed: true, allowed: true, testsExecuted: false });
    await writeFile(join(root, 'unowned.js'), 'export const x = true;');
    await vi.waitFor(
      () =>
        expect(results.at(-1)).toMatchObject({
          passed: false,
          allowed: true,
          testsExecuted: false,
        }),
      { timeout: 7000 },
    );
  } finally {
    control.abort();
    await live;
  }
}, 20000);
