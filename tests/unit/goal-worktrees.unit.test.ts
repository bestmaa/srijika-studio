import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  readdir,
  realpath,
  rm,
  rename,
  stat,
  symlink,
} from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi, onTestFinished } from 'vitest';
import {
  goalWorktreeStatus,
  createGoalWorktree,
  reviewGoalWorktree,
  artifactInventory,
  withArtifactBuild,
  type GoalWorktreeRequest,
} from '../../packages/developer-engine/src';
import { acquireClaim, releaseClaim } from '../../packages/developer-engine/src/project-claims.js';
import { checkpointGoal, createGoals } from '../../packages/developer-engine/src/project-goals.js';
import { runSrijikaCli } from '../../packages/cli/src/cli.js';

async function fixture(dirty = false) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'goal-worktrees-')));
  const root = join(base, 'project');
  vi.stubEnv('XDG_STATE_HOME', base);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(base, { force: true, recursive: true });
  });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
  );
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
  });
  const run = async (cwd: string, ...args: string[]) =>
    (
      await promisify(execFile)(
        'git',
        [
          '-c',
          'core.hooksPath=/dev/null',
          '-c',
          'core.longpaths=true',
          '-c',
          'user.name=Fixture',
          '-c',
          'user.email=fixture@example.invalid',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        { cwd, env },
      )
    ).stdout.trimEnd();
  const git = (...args: string[]) => run(root, ...args);
  await mkdir(root);
  await git('init', '-q', '-b', 'main');
  await writeFile(join(root, 'source.ts'), 'first');
  await writeFile(join(root, '.gitignore'), 'dist/\n.srijika/\n');
  await writeFile(join(root, 'shared.txt'), 'x'.repeat(1024 * 1024));
  await git('add', '.');
  await git('commit', '-qm', 'Initial fixture');
  const first = await git('rev-parse', 'HEAD');
  await writeFile(join(root, 'source.ts'), 'second');
  await git('add', 'source.ts');
  await git('commit', '-qm', 'Revised fixture');
  const commit = await git('rev-parse', 'HEAD');
  if (dirty) {
    await writeFile(join(root, 'source.ts'), 'staged');
    await git('add', 'source.ts');
    await writeFile(join(root, 'source.ts'), 'draft');
    await writeFile(join(root, 'notes.txt'), 'pending');
    await mkdir(join(root, 'dist'));
    await writeFile(join(root, 'dist/asset.png'), Buffer.from([0, 1, 2, 255]));
  }
  const snapshot = async () => {
    const paths = [
      'source.ts',
      'shared.txt',
      '.gitignore',
      '.git/index',
      '.git/HEAD',
      ...(dirty ? ['notes.txt', 'dist/asset.png'] : []),
    ];
    return {
      head: await git('rev-parse', 'HEAD'),
      branch: await git('branch', '--show-current'),
      files: await Promise.all(paths.map((path) => readFile(join(root, path), 'base64'))),
    };
  };
  const goal = 'catalog';
  const [task] = await createGoals(root, [
    { id: goal, title: 'Review catalog', criteria: ['Check changes.'] },
  ]);
  const revision = task!.revision;
  await checkpointGoal(root, goal, { action: 'start', revision });
  const owner = 'sam';
  const request = async (path = 'source.ts', at = commit) => {
    const result = await acquireClaim(root, { path, goal, owner, base: revision });
    if (!result.acquired) throw new Error();
    return { goal, owner, claimId: result.claim.id, commit: at, revision };
  };
  const create = async (input: GoalWorktreeRequest) => {
    const plan = await createGoalWorktree(root, input);
    if (plan.created) throw new Error();
    const result = await createGoalWorktree(root, input, plan.review);
    if (!result.created) throw new Error();
    return result;
  };
  const finish = async (id: string, action: 'remove' | 'reconcile' | 'detach') => {
    const plan = await reviewGoalWorktree(root, id, action);
    if (plan.applied) throw new Error();
    return reviewGoalWorktree(root, id, action, plan.review);
  };
  return { base, root, owner, commit, first, create, request, snapshot, finish, git, run };
}

it.each([false, true])(
  'isolates exact detached commits and preserves original contents, dirty=%s',
  async (dirty) => {
    const { root, first, owner, create, request, finish, snapshot, run } = await fixture(dirty);
    const original = await snapshot();
    const a = await request('source.ts', first);
    const b = await request('shared.txt');
    const start = performance.now();
    const one = await create(a);
    const ms = performance.now() - start;
    const two = await create(b);
    expect(one.env.CARGO_TARGET_DIR).not.toBe(two.env.CARGO_TARGET_DIR);
    expect(one.env.XDG_CACHE_HOME).not.toBe(two.env.XDG_CACHE_HOME);
    expect(await readFile(join(one.cwd, 'source.ts'), 'utf8')).toBe('first');
    expect(await readFile(join(two.cwd, 'source.ts'), 'utf8')).toBe('second');
    expect(await run(one.cwd, 'branch', '--show-current')).toBe('');
    const objects = async (path: string) =>
      realpath(
        join(
          path,
          await run(path, 'rev-parse', '--path-format=relative', '--git-common-dir'),
          'objects',
        ),
      );
    expect(await objects(one.cwd)).toBe(await objects(root));
    if (process.env['SRIJIKA_WORKTREE_BENCHMARK']) {
      const allocated = async (path: string) => {
        const list = await readdir(path, { recursive: true, withFileTypes: true });
        const files = list.filter((e) => e.isFile());
        let bytes = 0;
        for (const file of files)
          bytes += (await stat(join(file.parentPath, file.name))).blocks * 512;
        return bytes;
      };
      const admin = await run(one.cwd, 'rev-parse', '--absolute-git-dir');
      console.info({
        dirty,
        ms,
        checkout: await allocated(one.cwd),
        admin: await allocated(admin),
        shared: await allocated(await objects(root)),
      });
    }
    await expect(reviewGoalWorktree(root, one.id, 'remove')).rejects.toThrow(/released/);
    for (const item of [one, two]) {
      await releaseClaim(root, item.id, owner);
      expect(await finish(item.id, 'remove')).toMatchObject({ phase: 'removed' });
      await expect(stat(item.cwd)).rejects.toThrow();
    }
    expect(await snapshot()).toEqual(original);
  },
  30000,
);

it('retains pending edits, blocks stale removal, and allows reviewed detachment', async () => {
  const { root, create, owner, request, finish, snapshot } = await fixture(true);
  const original = await snapshot();
  const tree = await create(await request());
  await releaseClaim(root, tree.id, owner);
  const plan = await reviewGoalWorktree(root, tree.id, 'remove');
  if (plan.applied) throw new Error();
  const file = join(tree.cwd, 'source.ts');
  await writeFile(file, 'my changes');
  await expect(reviewGoalWorktree(root, tree.id, 'remove', plan.review)).rejects.toThrow(/clean/);
  expect(await readFile(file, 'utf8')).toBe('my changes');
  await writeFile(file, 'second');
  await mkdir(join(tree.cwd, 'dist'));
  await writeFile(join(tree.cwd, 'dist/data.sqlite'), 'untracked');
  await expect(reviewGoalWorktree(root, tree.id, 'remove')).rejects.toThrow(/clean/);
  expect(await finish(tree.id, 'detach')).toMatchObject({ phase: 'detached' });
  expect(await readFile(join(tree.cwd, 'dist/data.sqlite'), 'utf8')).toBe('untracked');
  await expect(reviewGoalWorktree(root, tree.id, 'remove')).rejects.toThrow(/managed/);
  expect(await snapshot()).toEqual(original);
}, 30000);

it('protects generated outputs during managed work and refuses replacement paths', async () => {
  const { root, create, request, finish, owner } = await fixture();
  const tree = await create(await request());
  const output = '.srijika/artifacts/web/app';
  await withArtifactBuild(tree.cwd, output, 'web', () =>
    writeFile(join(tree.cwd, output, 'index.html'), 'generated'),
  );
  expect(await artifactInventory(tree.cwd, { minAgeDays: 0 })).toMatchObject({
    selected: [],
    owned: [{ excluded: true }],
  });
  await releaseClaim(root, tree.id, owner);
  await rename(tree.cwd, tree.cwd + '-original');
  await mkdir(tree.cwd);
  await writeFile(join(tree.cwd, 'keep'), 'preserve');
  await expect(finish(tree.id, 'remove')).rejects.toThrow();
  expect(await readFile(join(tree.cwd, 'keep'), 'utf8')).toBe('preserve');
});

it('reconciles interruption and reports managed checkout state over the CLI', async () => {
  const { base, root, create, request, finish, owner } = await fixture();
  const tree = await create(await request());
  const file = (await readdir(base, { recursive: true })).find(
    (path) => path.endsWith(tree.id + '.json') && path.includes('worktree-'),
  )!;
  const record = join(base, file);
  const saved = JSON.parse(await readFile(record, 'utf8')) as Record<string, unknown>;
  expect(saved['compact']).toBe(process.platform === 'win32');
  if (process.platform !== 'win32') delete saved['compact'];
  await writeFile(record, JSON.stringify({ ...saved, phase: 'creating' }));
  expect(await goalWorktreeStatus(root, tree.id)).toMatchObject({ phase: 'creating', clean: true });
  expect(await finish(tree.id, 'reconcile')).toMatchObject({ phase: 'ready' });
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  expect(await runSrijikaCli(['worktrees', 'status', tree.id, '--project', root, '--json'])).toBe(
    0,
  );
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    phase: 'ready',
    active: true,
  });
  await releaseClaim(root, tree.id, owner);
  await finish(tree.id, 'remove');
  await writeFile(record, JSON.stringify({ ...saved, phase: 'removing' }));
  expect(await finish(tree.id, 'reconcile')).toMatchObject({ phase: 'removed' });
}, 30000);

it('rejects abbreviated refs, invalid claims, changed approvals and unsafe configuration', async () => {
  const { root, request, first, git, base } = await fixture();
  const input = await request();
  const preview = await createGoalWorktree(root, input);
  if (preview.created) throw new Error();
  await expect(createGoalWorktree(root, { ...input, owner: 'other' })).rejects.toThrow(/claim/);
  await expect(createGoalWorktree(root, { ...input, commit: 'HEAD' })).rejects.toThrow(/full/);
  await expect(
    createGoalWorktree(root, { ...input, commit: first }, preview.review),
  ).rejects.toThrow(/Review/);
  await git('config', 'filter.review.smudge', 'false');
  await expect(createGoalWorktree(root, input)).rejects.toThrow(/filter/);
  expect(await readdir(base)).not.toContain('.srijika-artifacts-v1');
});

it('retains a locked worktree after failed removal and reconciles before retrying', async () => {
  const { root, owner, finish, git, create, request, snapshot } = await fixture();
  const before = await snapshot();
  const item = await create(await request());
  await releaseClaim(root, item.id, owner);
  await git('worktree', 'lock', item.cwd);
  await expect(finish(item.id, 'remove')).rejects.toThrow(/Git/);
  expect(await goalWorktreeStatus(root, item.id)).toMatchObject({ phase: 'removing', clean: true });
  await git('worktree', 'unlock', item.cwd);
  await finish(item.id, 'reconcile');
  expect(await finish(item.id, 'remove')).toMatchObject({ phase: 'removed' });
  expect(await snapshot()).toEqual(before);
}, 30000);

it('refuses a linked Git administration directory before publishing any worktree', async () => {
  const { root, base, request } = await fixture();
  const input = await request();
  const other = join(base, 'unrelated');
  await mkdir(other);
  await symlink(other, join(root, '.git/worktrees'), 'junction');
  await expect(createGoalWorktree(root, input)).rejects.toThrow(/symbolic link/);
  expect(await readdir(other)).toEqual([]);
});
