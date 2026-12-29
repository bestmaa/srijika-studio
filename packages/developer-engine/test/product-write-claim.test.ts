import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  acquireClaim,
  listClaims,
  releaseClaim,
  withProductWriteClaim,
} from '../src/project-claims.js';
import { checkpointGoal, createGoals } from '../src/project-goals.js';

const plan = 'a'.repeat(64);
const file = 'public/src/features/trail/session.js';

async function isolated() {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'write-claim-')));
  const state = join(folder, 'state');
  await mkdir(state);
  vi.stubEnv('XDG_STATE_HOME', state);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(folder, { force: true, recursive: true });
  });
  return folder;
}

async function project(marker: 'workspace' | 'git') {
  const root = join(await isolated(), 'project');
  const app = join(root, 'apps', 'game');
  await mkdir(join(app, 'public/src/features/trail'), { recursive: true });
  await writeFile(join(app, file), 'export const online = false;');
  if (marker === 'git') {
    await mkdir(join(root, '.git'));
    await writeFile(join(root, '.git/HEAD'), 'ref: refs/heads/main');
  } else {
    await writeFile(
      join(root, 'srijika.workspace.json'),
      JSON.stringify({ version: 3, apps: [{ id: 'game', root: 'apps/game', kind: 'browser' }] }),
    );
  }
  const [goal] = await createGoals(root, [
    { id: 'release', title: 'Prepare release', criteria: ['Check game files.'] },
  ]);
  const base = goal!.revision;
  await checkpointGoal(root, 'release', { action: 'start', revision: base });
  const request = { owner: 'jules', goal: 'release', base };
  return { root, app, request };
}

it.each(['workspace', 'git'] as const)(
  'guards repairs and new subtrees across a %s',
  async (marker) => {
    const { root, app, request } = await project(marker);
    const apps = join(root, 'apps');
    const write = vi.fn(() => Promise.resolve('done'));
    const read = await acquireClaim(root, { ...request, mode: 'read', path: 'apps/game/public' });
    if (!read.acquired) throw new Error('Expected a read claim.');
    await expect(withProductWriteClaim(app, file, false, plan, write)).rejects.toThrow(/conflicts/);
    const output = await acquireClaim(root, {
      ...request,
      output: true,
      path: 'apps/harbor/index.html',
    });
    if (!output.acquired) throw new Error('Expected an output claim.');
    await expect(withProductWriteClaim(apps, 'harbor', true, plan, write)).rejects.toThrow(
      /conflicts/,
    );
    expect(write).not.toHaveBeenCalled();

    await releaseClaim(root, read.claim.id, request.owner);
    await releaseClaim(root, output.claim.id, request.owner);
    expect(
      await withProductWriteClaim(app, file, false, plan, async () => {
        const regular = await acquireClaim(root, { ...request, path: 'apps/game/' + file });
        expect(regular).toMatchObject({ acquired: false, conflicts: [{ reason: 'path' }] });
        return 'approved';
      }),
    ).toBe('approved');
    await withProductWriteClaim(apps, 'harbor', true, plan, async () => {
      const nested = await acquireClaim(root, { ...request, path: 'apps/harbor/index.html' });
      expect(nested).toMatchObject({ acquired: false, conflicts: [{ reason: 'output' }] });
      expect((await listClaims(apps)).claims).toMatchObject([
        { path: 'harbor', generated: true, stale: null },
      ]);
      await mkdir(join(apps, 'harbor'));
    });
    expect((await listClaims(root)).claims).toEqual([]);
  },
);

it('releases after a failed write and never replays a callback on a retryable error', async () => {
  const { app } = await project('workspace');
  const write = vi.fn(() => Promise.reject(new Error('Task checkpoint changed. Review.')));
  await expect(withProductWriteClaim(app, file, false, plan, write)).rejects.toThrow(
    /checkpoint changed/,
  );
  expect(write).toHaveBeenCalledOnce();
  expect((await listClaims(app)).claims).toEqual([]);
  const run = () =>
    withProductWriteClaim(app, file, false, plan, async () => {
      await expect(withProductWriteClaim(app, file, false, plan, write)).rejects.toThrow(
        /conflicts/,
      );
      return true;
    });
  await expect(run()).resolves.toBe(true);
  expect(write).toHaveBeenCalledOnce();
});

it('permits a standalone destination beside private state but never bypasses workspace boundaries', async () => {
  const root = await isolated();
  const create = vi.fn(() => mkdir(join(root, 'harbor')));
  await withProductWriteClaim(root, 'harbor', true, plan, create);
  await expect(withProductWriteClaim(root, 'harbor', true, plan, create)).rejects.toThrow(/vacant/);
  await expect(withProductWriteClaim(root, '..', true, plan, create)).rejects.toThrow();
  await expect(withProductWriteClaim(root, 'shelf', true, 'bad', create)).rejects.toThrow();
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: ['hidden'] }),
  );
  await expect(withProductWriteClaim(root, 'hidden', true, plan, create)).rejects.toThrow(/denied/);
  await writeFile(join(root, 'srijika.workspace.json'), '{}');
  await expect(withProductWriteClaim(root, 'shelf', true, plan, create)).rejects.toThrow(
    /outside the checkout/,
  );
  expect(create).toHaveBeenCalledOnce();
});
