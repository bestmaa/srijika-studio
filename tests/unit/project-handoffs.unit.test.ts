import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  acknowledgeProjectHandoff,
  inspectProjectHandoff,
  previewProjectHandoff,
  refreshProjectHandoff,
  sendProjectHandoff,
  type HandoffParty,
} from '../../packages/developer-engine/src/project-handoffs';
import { createWorkPermissions } from '../../packages/developer-engine/src/work-permissions';
import {
  createGoals,
  checkpointGoal,
  goalSnapshot,
} from '../../packages/developer-engine/src/project-goals';
import { acquireClaim } from '../../packages/developer-engine/src/project-claims';
import { saveDecision } from '../../packages/developer-engine/src/local/project-memory';
import { changes, writeBuildFile, writeBuildFixture } from '../fixtures/mixed-build';

let base: string, root: string, other: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'project-handoff-')));
  root = join(base, 'primary');
  other = join(base, 'receiver');
  vi.stubEnv('XDG_STATE_HOME', base);
  await writeBuildFixture(root);
  await writeBuildFixture(other);
  // Use the same bidirectional Git marker layout as a linked worktree.
  const child = '.git/worktrees/receiver';
  const head = 'ref: refs/heads/main\n';
  await writeBuildFile(root, '.git/HEAD', head);
  await writeBuildFile(root, child + '/HEAD', head);
  await writeBuildFile(root, child + '/commondir', '../..\n');
  await writeBuildFile(root, child + '/gitdir', join(other, '.git') + '\n');
  await writeBuildFile(other, '.git', 'gitdir: ' + join(root, child) + '\n');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true });
});

async function party(
  project: string,
  task: string,
  paths: string[] = ['.'],
): Promise<HandoffParty> {
  const { revision } = await goalSnapshot(project);
  const scope = { root: project, task, revision };
  const boundary = createWorkPermissions(
    project === root
      ? {
          currentRevision: async ({ root: requested }) => (await goalSnapshot(requested)).revision,
        }
      : {},
  );
  boundary.grant({ scope, capability: 'read', paths });
  return { scope, boundary };
}

async function prepare() {
  const [goal] = await createGoals(root, [
    {
      id: 'catalog',
      title: 'Internal rollout discussion',
      criteria: ['Run internal owner cases', 'Review private design options'],
    },
  ]);
  const source = goal!;
  await checkpointGoal(root, source.id, { action: 'start', revision: source.revision });
  await checkpointGoal(root, source.id, {
    action: 'checkpoint',
    revision: source.revision,
    step: 'Private work notes stayed local',
  });
  const claim = await acquireClaim(root, {
    goal: source.id,
    owner: 'first',
    base: source.revision,
    path: changes.publicApi,
  });
  expect(claim.acquired).toBe(true);
  const decision = await saveDecision(root, {
    selector: changes.publicApi,
    note: 'Private rationale stays in the local history.',
    revision: source.revision,
    category: 'decision',
    source: { file: changes.publicApi, line: 1, column: 1 },
  });
  const sender = await party(root, source.id);
  const recipient = await party(other, 'reviewer');
  const request = {
    sender,
    recipient,
    paths: [changes.publicApi, changes.ui],
    decisions: [decision],
  };
  const preview = await previewProjectHandoff(request);
  return { request, preview };
}

async function approve(
  request: Awaited<ReturnType<typeof prepare>>['request'],
  preview: Awaited<ReturnType<typeof prepare>>['preview'],
) {
  request.sender.boundary.grant({
    scope: request.sender.scope,
    capability: 'network',
    paths: preview.operation.paths!,
    destinations: [preview.operation.destination!],
  });
  return request.sender.boundary.approve(preview.operation);
}

it('sends reviewed reference-only context across fresh clients and acknowledges without executing', async () => {
  const { request, preview } = await prepare();
  const send = vi.fn((serialized: string) => Promise.resolve(serialized));
  await expect(
    sendProjectHandoff(request, preview.review, 'not-an-approval', send),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  const permission = await approve(request, preview);
  const different = { ...request, questions: ['Should the next check cover the seller?'] };
  const changed = await previewProjectHandoff(different);
  await expect(sendProjectHandoff(different, changed.review, permission, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  const text = await sendProjectHandoff(request, preview.review, permission, send);
  expect(send).toHaveBeenCalledOnce();
  expect(text).toContain('orders/contract/list');
  for (const privateText of [
    'Internal rollout',
    'Private work notes',
    'Private rationale',
    'private design',
    root,
    other,
  ])
    expect(text).not.toContain(privateText);
  expect(preview.bundle).toMatchObject({
    source: { remainingChecks: 2, state: 'active', checkpoints: 1, reportedEvidence: 0 },
  });
  expect(preview.bundle.files.find(({ path }) => path === changes.publicApi)?.claim).toMatch(
    /^[a-f0-9]{64}$/,
  );
  expect(preview.bundle.decisions).toHaveLength(1);

  const fresh = await party(other, 'reviewer');
  const report = await inspectProjectHandoff(text, fresh);
  expect(report).toMatchObject({ verified: false, stale: false, withheld: 0 });
  expect(report.files.map(({ path }) => path)).toEqual([changes.publicApi, changes.ui]);
  expect(report.contracts.length).toBeGreaterThan(0);
  await expect(acknowledgeProjectHandoff(text, report.review, fresh)).rejects.toThrow();
  fresh.boundary.grant({ scope: fresh.scope, capability: 'write', paths: ['.'] });
  expect(await acknowledgeProjectHandoff(text, report.review, fresh)).toMatchObject({
    id: preview.bundle.id,
    acknowledged: true,
    verified: false,
  });
  expect(await acknowledgeProjectHandoff(text, report.review, fresh)).toMatchObject({
    acknowledged: true,
  });
  expect(
    await fresh.boundary.check({ scope: fresh.scope, capability: 'test', paths: ['.'] }),
  ).toEqual({ allowed: false, reason: 'grant-required' });
  await expect(sendProjectHandoff(request, preview.review, permission, send)).rejects.toThrow();
  expect(send).toHaveBeenCalledOnce();
}, 20_000);

it('refreshes a stale linked worktree and withholds paths after permission changes', async () => {
  const { request, preview } = await prepare();
  const permission = await approve(request, preview);
  const text = await sendProjectHandoff(request, preview.review, permission, (wire) =>
    Promise.resolve(wire),
  );
  const before = await inspectProjectHandoff(text, request.recipient);
  await writeBuildFile(
    other,
    changes.publicApi,
    'export default {id: "changed",fields:{id:{type:"uuid",primary:true}},operations:{list:{policy:"reader"}}} as const;',
  );
  const fresh = await party(other, 'reviewer', [changes.publicApi]);
  const refreshed = await refreshProjectHandoff(text, fresh);
  expect(refreshed).toMatchObject({
    stale: true,
    withheld: 1,
    verified: false,
    contracts: [],
    decisions: [],
  });
  expect(refreshed.files).toHaveLength(1);
  expect(refreshed.files[0]).toMatchObject({ path: changes.publicApi, stale: true });
  expect(JSON.stringify(refreshed)).not.toContain(changes.ui);
  expect(refreshed.review).not.toBe(before.review);
  const wrongTask = await party(other, 'someone-else');
  await expect(inspectProjectHandoff(text, wrongTask)).rejects.toThrow(/different recipient/);
  await expect(inspectProjectHandoff(text, request.sender)).rejects.toThrow(/different recipient/);
  await expect(
    inspectProjectHandoff(text.replace('Home.ui.tsx', 'Other.ui.tsx'), fresh),
  ).rejects.toThrow(/Invalid project handoff/);
});

it('omits inaccessible references before sending and invalidates a reviewed draft when sources change', async () => {
  const { request, preview } = await prepare();
  const restricted = await party(other, 'reviewer', [changes.publicApi]);
  const narrower = { ...request, recipient: restricted };
  const safe = await previewProjectHandoff(narrower);
  expect(safe.bundle.omitted.files).toBe(1);
  expect(JSON.stringify(safe.bundle)).not.toContain(changes.ui);
  expect(safe.review).not.toEqual(preview.review);
  const approval = await approve(narrower, safe);
  const deliver = vi.fn((text: string) => Promise.resolve(text));
  await writeBuildFile(root, changes.server, 'export const scale = () => 4;');
  await expect(sendProjectHandoff(narrower, safe.review, approval, deliver)).rejects.toThrow();
  expect(deliver).not.toHaveBeenCalled();
});

it.runIf(process.env['SRIJIKA_HANDOFF_BENCHMARK'] === '1')(
  'compares repeated handoff refreshes with scanning fresh context',
  async () => {
    const { request, preview } = await prepare();
    const permission = await approve(request, preview);
    const text = await sendProjectHandoff(request, preview.review, permission, (wire) =>
      Promise.resolve(wire),
    );
    const iterations = 5;
    let refreshMs = 0,
      freshMs = 0,
      refreshBytes = Buffer.byteLength(text),
      fullBytes = 0;
    for (let index = 0; index < iterations; index++) {
      let start = performance.now();
      const local = await refreshProjectHandoff(text, request.recipient);
      refreshMs += performance.now() - start;
      expect(local.files).toHaveLength(2);
      expect(local.source.remainingChecks).toBe(2);
      refreshBytes += Buffer.byteLength(JSON.stringify(local));

      start = performance.now();
      const snapshot = await previewProjectHandoff(request);
      freshMs += performance.now() - start;
      expect(snapshot.bundle.source.remainingChecks).toBe(local.source.remainingChecks);
      fullBytes += Buffer.byteLength(JSON.stringify(snapshot.bundle));
    }
    console.log(
      JSON.stringify({
        iterations,
        refreshMs,
        freshMs,
        transmittedHandoffBytes: Buffer.byteLength(text),
        repeatedSnapshotBytes: fullBytes,
        totalLocalRefreshBytes: refreshBytes,
        filesPerRefresh: 2,
        fullGraphScansInRefresh: 0,
        fullGraphScansInPreview: iterations,
        omittedPrerequisites: 0,
      }),
    );
  },
  25_000,
);
