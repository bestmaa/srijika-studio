import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi, onTestFinished } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli.js';
import {
  acquireClaim,
  handoffClaim,
  releaseClaim,
  listClaims,
  type ClaimRequest,
} from '../../packages/developer-engine/src/index.js';
import {
  checkpointGoal,
  createGoals,
  goalSnapshot,
} from '../../packages/developer-engine/src/project-goals.js';

const core = 'kit/src/core.ts';
const barrel = 'kit/index.ts';

async function initialize(root: string) {
  await mkdir(join(root, 'kit/src'), { recursive: true });
  await writeFile(
    join(root, 'srijika.workspace.json'),
    JSON.stringify({ version: 3, apps: [{ id: 'kit', root: 'kit', kind: 'package' }] }),
  );
  await writeFile(
    join(root, 'kit/package.json'),
    JSON.stringify({ name: '@shop/kit', exports: './index.js' }),
  );
  await writeFile(
    join(root, core),
    'export function total():number{return 3;} export function count():number{return 7;}',
  );
  await writeFile(join(root, barrel), "export {total as quote} from './src/core.js';");
  await createGoals(
    root,
    ['billing', 'service', 'future'].map((id) => ({
      id,
      title: id,
      criteria: ['Review behavior.'],
    })),
  );
  const { revision } = await goalSnapshot(root);
  for (const id of ['billing', 'service'])
    await checkpointGoal(root, id, { action: 'start', revision });
  return revision;
}

async function fixture() {
  const state = await realpath(await mkdtemp(join(tmpdir(), 'claims-')));
  vi.stubEnv('XDG_STATE_HOME', state);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(state, { recursive: true, force: true });
  });
  const root = join(state, 'project');
  const base = await initialize(root);
  const first = { owner: 'jules', goal: 'billing', base, path: core };
  const other = { owner: 'river', goal: 'service', base, path: core };
  return { root, state, first, other, base };
}

it('detects overlapping concurrent writes, aliases, generated outputs and shared reads', async () => {
  const { root, first, other } = await fixture();
  type Edit = Partial<ClaimRequest>;
  const cases: [Edit, Edit, string | null][] = [
    [{ path: 'one.ts' }, { path: 'one.ts' }, 'path'],
    [{ path: 'src/values.ts' }, { path: './src//./VALUES.ts' }, 'path'],
    [{ path: 'dist/shop', output: true }, { path: 'dist/shop/bundle.js' }, 'output'],
    [
      { path: 'generated/client.ts', output: true },
      { path: 'generated/client.ts', mode: 'read' },
      'output',
    ],
    [{ path: 'tree' }, { path: 'tree/sub/a.ts' }, 'subtree'],
    [{ path: 'readme.md', mode: 'read' }, { path: 'readme.md', mode: 'read' }, null],
    [{ path: 'scripts/one.ts' }, { path: 'scripts/two.ts' }, null],
    [{ path: 'dist/server', output: true }, { path: 'dist/server-v2', output: true }, null],
    [{ path: core, symbol: 'total' }, { path: barrel, symbol: 'quote' }, 'symbol'],
  ];
  const elapsed: number[] = [];
  let overlaps = 0,
    falseConflicts = 0;
  for (const [a, b, reason] of cases) {
    const start = performance.now();
    const pair = await Promise.all([
      acquireClaim(root, { ...first, ...a }),
      acquireClaim(root, { ...other, ...b }),
    ]);
    elapsed.push(performance.now() - start);
    const blocked = pair.filter((item) => !item.acquired);
    if (reason !== null) overlaps += blocked.length;
    else falseConflicts += blocked.length;
    expect(blocked).toHaveLength(reason === null ? 0 : 1);
    if (reason !== null) expect(blocked[0]!.conflicts[0]?.reason).toBe(reason);
  }
  if (process.env['SRIJIKA_CLAIM_BENCHMARK'])
    console.info({
      pairs: cases.length,
      overlaps,
      falseConflicts,
      medianPairMs: elapsed.sort((a, b) => a - b)[4],
      maxPairMs: elapsed.at(-1),
    });
  expect(overlaps).toBe(6);
  expect(falseConflicts).toBe(0);
  expect((await listClaims(root)).claims).toHaveLength(12);
  expect((await acquireClaim(root, { ...other, symbol: 'count' })).acquired).toBe(true);
  expect((await acquireClaim(root, other)).acquired).toBe(false);
}, 30000);

it('rejects stale or inactive goals and allows explicit release after an edit', async () => {
  const { root, first, other, base } = await fixture();
  await expect(acquireClaim(root, { ...first, goal: 'future' })).rejects.toThrow(/active/);
  await expect(acquireClaim(root, { ...first, goal: 'missing' })).rejects.toThrow(/active/);
  await expect(acquireClaim(root, { ...first, base: 'a'.repeat(64) })).rejects.toThrow(/Stale/);
  await expect(acquireClaim(root, { ...first, ttl: 86401 })).rejects.toThrow();
  await expect(acquireClaim(root, { ...first, path: '../outside' })).rejects.toThrow();
  await expect(acquireClaim(root, { ...first, path: 'kit/.env' })).rejects.toThrow();
  const claim = await acquireClaim(root, first);
  if (!claim.acquired) throw new Error();
  const { id } = claim.claim;
  await expect(releaseClaim(root, id, other.owner)).rejects.toThrow(/owned/);
  await writeFile(join(root, core), 'export const changed = true;');
  await expect(acquireClaim(root, other)).rejects.toThrow(/Stale/);
  await expect(handoffClaim(root, id, first.owner, other.owner, other.goal, base)).rejects.toThrow(
    /Stale/,
  );
  expect((await listClaims(root)).claims[0]).toMatchObject({ id, stale: true });
  await releaseClaim(root, id, first.owner);
  expect((await listClaims(root)).claims).toEqual([]);
});

it('publishes a reviewed handoff atomically, survives an abandoned write and preserves expiry', async () => {
  const { root, state, first, other, base } = await fixture();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  onTestFinished(() => clock.mockRestore());
  const result = await acquireClaim(root, { ...first, ttl: 10 });
  if (!result.acquired) throw new Error();
  const { id, expires } = result.claim;
  const handoff = (review?: string) =>
    handoffClaim(root, id, first.owner, other.owner, other.goal, base, review);
  const plan = await handoff();
  if (plan.transferred) throw new Error();
  const folder = join(state, '.srijika-claims-v1');
  const dir = join(folder, (await readdir(folder))[0]!);
  await writeFile(join(dir, 'abandoned.tmp'), '{"remove":', { mode: 0o600 });
  await expect(handoff('bad')).rejects.toThrow(/preview/);
  expect((await listClaims(root)).claims).toMatchObject([{ id, owner: first.owner }]);
  clock.mockReturnValue(now + 500);
  const attempts = await Promise.allSettled([handoff(plan.review), handoff(plan.review)]);
  expect(attempts.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
  expect((await listClaims(root)).claims).toMatchObject([
    { owner: other.owner, goal: other.goal, expires },
  ]);
  await expect(releaseClaim(root, id, first.owner)).rejects.toThrow();
  expect((await acquireClaim(root, first)).acquired).toBe(false);
  clock.mockReturnValue(expires);
  expect((await listClaims(root)).claims).toEqual([]);
  expect((await acquireClaim(root, first)).acquired).toBe(true);
});

it('coordinates linked worktrees and nested projects while keeping separate repositories independent', async () => {
  const { root, state, first } = await fixture();
  const git = join(root, '.git');
  const other = join(state, 'linked');
  const marker = join(git, 'worktrees', 'linked');
  await mkdir(marker, { recursive: true });
  await mkdir(other);
  for (const path of [git, marker]) await writeFile(join(path, 'HEAD'), 'a'.repeat(40));
  await writeFile(join(marker, 'commondir'), '../..');
  await writeFile(join(marker, 'gitdir'), join(other, '.git'));
  await writeFile(join(other, '.git'), 'gitdir: ' + marker);
  const otherRevision = await initialize(other);
  expect((await acquireClaim(root, first)).acquired).toBe(true);
  const conflict = await acquireClaim(other, { ...first, owner: 'ryn', base: otherRevision });
  expect(conflict).toMatchObject({
    acquired: false,
    conflicts: [{ reason: 'path', local: false, path: '[withheld]' }],
  });
  const nested = join(root, 'kit');
  const [goal] = await createGoals(nested, [
    { id: 'billing', title: 'Review', criteria: ['Review.'] },
  ]);
  await checkpointGoal(nested, 'billing', { action: 'start', revision: goal!.revision });
  expect(
    (await acquireClaim(nested, { ...first, path: 'src/core.ts', base: goal!.revision })).acquired,
  ).toBe(false);
  const separate = join(state, 'separate');
  const base = await initialize(separate);
  expect((await acquireClaim(separate, { ...first, base })).acquired).toBe(true);
  await writeFile(join(marker, 'gitdir'), join(root, '.git'));
  await expect(listClaims(other)).rejects.toThrow(/worktree/);
});

it('keeps CLI conflicts actionable and blocks links and corrupt claims', async () => {
  const { root, state, base } = await fixture();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const args = [
    'claims',
    'acquire',
    'billing',
    '--project',
    root,
    '--base',
    base,
    '--path',
    core,
    '--json',
  ];
  expect(await runSrijikaCli([...args, '--owner', 'cam'])).toBe(0);
  expect(await runSrijikaCli([...args, '--owner', 'jo'])).toBe(1);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    acquired: false,
    conflicts: [{ owner: 'cam', reason: 'path' }],
  });
  await expect(runSrijikaCli([...args, '--owner', 'cam', '--owner', 'jo'])).rejects.toThrow(
    /Duplicate/,
  );
  await symlink(join(root, 'kit'), join(root, 'dist'), 'junction');
  await expect(
    runSrijikaCli([
      'claims',
      'acquire',
      'billing',
      '--owner',
      'jo',
      '--project',
      root,
      '--base',
      base,
      '--output',
      'dist/client.js',
    ]),
  ).rejects.toThrow(/symbolic link/);
  const folder = join(state, '.srijika-claims-v1');
  const dir = join(folder, (await readdir(folder))[0]!);
  const file = join(dir, '00000001.json');
  const old = await readFile(file, 'utf8');
  await writeFile(file, old.slice(0, 80));
  await expect(listClaims(root)).rejects.toThrow(/Malformed/);
});

it('withholds a claimed child path when a project later restricts it', async () => {
  const { root, first } = await fixture();
  const saved = await acquireClaim(root, first);
  if (!saved.acquired) throw new Error();
  await writeFile(
    join(root, 'kit/srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: ['src/core.ts'] }),
  );
  const result = await listClaims(root);
  expect(result.claims[0]).toMatchObject({ path: '[withheld]', stale: true });
  expect(JSON.stringify(result)).not.toContain(core);
  await releaseClaim(root, saved.claim.id, first.owner);
});
