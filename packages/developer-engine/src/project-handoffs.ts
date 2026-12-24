import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { projectIdentity } from './artifact-store.js';
import { loadProjectImpact } from './backend/context.js';
import { digest } from './backend/impact.js';
import { authorizedWorktree } from './build-worktree.js';
import { safeClaimPath } from './claim-scope.js';
import { disclosurePolicy } from './disclosure.js';
import {
  handoffEnvelope,
  maxHandoffBytes,
  maxHandoffFiles,
  maxContractFacts,
  maxDecisionRefs,
  parseProjectHandoff,
  type HandoffBody,
} from './handoff-format.js';
import { readDecisions } from './local/project-memory.js';
import { listClaims } from './project-claims.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { goalSnapshot } from './project-goals.js';
import type { WorkOperation, WorkPermissions, WorkScope } from './work-permissions.js';
import { readJournal, recordCheckpoint } from './work-journal.js';
import { buildInputs } from './workspace-build-plan.js';
import { loadWorkspaceGraph } from './workspace-graph.js';

export { parseProjectHandoff, type ProjectHandoff } from './handoff-format.js';

export interface HandoffParty {
  scope: WorkScope;
  boundary: WorkPermissions;
}

export interface ProjectHandoffRequest {
  sender: HandoffParty;
  recipient: HandoffParty;
  paths: readonly string[];
  decisions?: readonly string[];
  questions?: readonly string[];
}

function read(party: HandoffParty, action: string, paths: readonly string[]): WorkOperation {
  return { scope: party.scope, capability: 'read', action, paths };
}

function boundedPaths(paths: readonly string[]) {
  if (!paths.length || paths.length > 32 || !paths.every(safeClaimPath))
    throw new Error('Choose up to 32 project-relative changed files.');
  return [...new Set(paths)].sort();
}

function hash(data: Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

function owner(path: string) {
  return (
    path.match(/^.*?(?:features|shared)\/[^/]+(?:\/(?:operations|slots|parts)\/[^/]+)*/u)?.[0] ??
    posix.dirname(path)
  );
}

async function visible(party: HandoffParty, fs: FS, path: string, text?: string) {
  const grant = await party.boundary.check(read(party, 'handoffs.reference', [path]));
  if (!grant.allowed) return false;
  const rootPolicy = await disclosurePolicy(fs.root);
  if (!rootPolicy.allowsPath(path) || (text !== undefined && !rootPolicy.allowsText(text)))
    return false;
  const folders = path.split('/').slice(0, -1);
  let parent = '';
  for (const [index, folder] of folders.entries()) {
    parent = parent ? parent + '/' + folder : folder;
    if (!(await fs.isRegularFile(parent + '/srijika.disclosure.json'))) continue;
    const child = await disclosurePolicy(fs.resolve(parent));
    if (
      !child.allowsPath(
        path
          .split('/')
          .slice(index + 1)
          .join('/'),
      ) ||
      (text !== undefined && !child.allowsText(text))
    )
      return false;
  }
  return true;
}

async function checkout(sender: FS, recipientRoot: string) {
  const recipient = await FS.open(recipientRoot);
  if (recipient.root !== sender.root) await authorizedWorktree(sender.root, recipient.root);
  return recipient;
}

async function publicFacts(root: string) {
  const sources = await loadWorkspaceGraph(root, { cache: 'off' })
    .catch(async () => (await loadProjectImpact(root)).graph)
    .catch(() => undefined);
  return sources?.nodes ?? [];
}

function contractKind(kind: string): kind is HandoffBody['contracts'][number]['kind'] {
  return ['resource', 'field', 'operation', 'contract', 'export'].includes(kind);
}

export async function previewProjectHandoff(request: ProjectHandoffRequest) {
  const { sender, recipient } = request;
  const paths = boundedPaths(request.paths);
  const questions = [...new Set(request.questions ?? [])];
  if (
    questions.length > 8 ||
    questions.some((question) => !question.trim() || question.length > 200)
  )
    throw new Error('Use up to eight short questions for this handoff.');
  const wanted = new Set(request.decisions ?? []);
  if (wanted.size > maxDecisionRefs || [...wanted].some((id) => !/^[a-f0-9]{64}$/u.test(id)))
    throw new Error('Choose up to eight active decision IDs to reference.');

  return sender.boundary.execute(read(sender, 'handoffs.preview', ['.']), async () => {
    const fs = await FS.open(sender.scope.root);
    const other = await checkout(fs, recipient.scope.root);
    const [goals, claims, policy] = await Promise.all([
      goalSnapshot(fs.root, { boundary: sender.boundary }),
      listClaims(fs.root),
      disclosurePolicy(fs.root),
    ]);
    const goal = goals.goals.find(({ id }) => id === sender.scope.task);
    if (!goal || goals.revision !== sender.scope.revision || claims.revision !== goals.revision)
      throw new Error('Revalidate the sending goal at the current source revision.');
    const otherPolicy = await disclosurePolicy(other.root);
    if (
      !otherPolicy.allowsText(goal.id) ||
      !policy.allowsText(recipient.scope.task) ||
      !otherPolicy.allowsText(recipient.scope.task)
    )
      throw new Error('Handoff scope is withheld.');
    const activeClaims = claims.claims.filter(({ goal: id, local }) => local && id === goal.id);
    const reportedEvidence = goal.revision === goals.revision ? goal.evidence.length : 0;
    const body: HandoffBody = {
      version: 1,
      source: {
        goal: goal.id,
        revision: goals.revision,
        state: goal.state,
        stale: goal.revision !== goals.revision,
        open: goal.blockedBy,
        criteria: goal.criteria.length,
        reportedEvidence,
        checkpoints: goal.steps.length,
        remainingChecks: goal.criteria.length - reportedEvidence,
      },
      recipient: {
        checkout: await projectIdentity(other),
        task: recipient.scope.task,
        revision: recipient.scope.revision,
      },
      questions: questions.filter(
        (question) => policy.allowsText(question) && otherPolicy.allowsText(question),
      ),
      evidence: [],
      files: [],
      contracts: [],
      decisions: [],
      omitted: { files: paths.length, contracts: 0, decisions: wanted.size },
    };

    function room() {
      return (
        Buffer.byteLength(JSON.stringify(handoffEnvelope(body)), 'utf8') <= maxHandoffBytes - 64
      );
    }
    for (const path of paths) {
      if (body.files.length >= maxHandoffFiles) break;
      const ownerPath = owner(path);
      if (
        !(await visible(sender, fs, path, ownerPath)) ||
        !(await visible(recipient, other, path, ownerPath))
      )
        continue;
      const claim = activeClaims.find((entry) => entry.path === path);
      const checksum = await sender.boundary.execute(
        read(sender, 'handoffs.digest', [path]),
        async () => hash((await fs.readBytes(path, 4 * 1024 * 1024)).data),
      );
      body.files.push({
        path,
        digest: checksum,
        owner: ownerPath,
        ...(claim && { claim: claim.id }),
      });
      if (!room()) {
        body.files.pop();
        break;
      }
      body.omitted.files--;
    }
    const byPath = new Map(body.files.map(({ path }, index) => [path, index]));
    if (reportedEvidence)
      for (const path of goal.evidence) {
        const index = byPath.get(path);
        if (index !== undefined) body.evidence.push(index);
      }
    if (body.files.length > 0) {
      for (const { id, kind, location } of await publicFacts(fs.root)) {
        const file = byPath.get(location.file);
        if (file === undefined || !contractKind(kind)) continue;
        if (
          body.contracts.length >= maxContractFacts ||
          !(await visible(sender, fs, location.file, id)) ||
          !(await visible(recipient, other, location.file, id))
        ) {
          body.omitted.contracts++;
          continue;
        }
        body.contracts.push({ file, id, kind, line: location.line, column: location.column });
        if (!room()) {
          body.contracts.pop();
          body.omitted.contracts++;
        }
      }
      if (wanted.size)
        for (const row of await readDecisions(fs.root, policy)) {
          const file = row.source && byPath.get(row.source.file);
          if (file === undefined || !wanted.has(row.id)) continue;
          body.decisions.push({ file, id: row.id, category: row.category ?? 'decision' });
          if (room()) body.omitted.decisions--;
          else body.decisions.pop();
        }
    }
    if (
      (await buildInputs(fs)).revision !== goals.revision ||
      (await disclosurePolicy(fs.root)).revision !== policy.revision
    )
      throw new Error('Worktree changed. Rebuild the handoff preview.');
    const bundle = handoffEnvelope(body);
    parseProjectHandoff(JSON.stringify(bundle));
    const operation: WorkOperation = {
      scope: sender.scope,
      capability: 'network',
      action: 'handoffs.send:' + bundle.id,
      destination: 'handoff:' + bundle.recipient.checkout,
      paths: body.files.map(({ path }) => path),
      external: true,
    };
    return { review: bundle.id, bundle, operation };
  });
}

export async function sendProjectHandoff<T>(
  request: ProjectHandoffRequest,
  review: string,
  approval: string,
  deliver: (serialized: string) => Promise<T>,
) {
  const draft = await previewProjectHandoff(request);
  if (review !== draft.review) throw new Error('Handoff changed. Review a fresh preview.');
  return request.sender.boundary.execute({ ...draft.operation, approval }, async () => {
    const fs = await FS.open(request.recipient.scope.root);
    const policy = await disclosurePolicy(fs.root);
    if (draft.bundle.questions.some((question) => !policy.allowsText(question)))
      throw new Error('Recipient disclosure changed.');
    if ((await projectIdentity(fs)) !== draft.bundle.recipient.checkout)
      throw new Error('Recipient worktree changed.');
    for (const file of draft.bundle.files) {
      if (!(await visible(request.recipient, fs, file.path, file.owner)))
        throw new Error('Recipient cannot read an advertised reference.');
    }
    for (const fact of draft.bundle.contracts)
      if (!(await visible(request.recipient, fs, draft.bundle.files[fact.file]!.path, fact.id)))
        throw new Error('Recipient cannot read an advertised contract.');
    return deliver(JSON.stringify(draft.bundle));
  });
}

export async function inspectProjectHandoff(serialized: string, recipient: HandoffParty) {
  const bundle = parseProjectHandoff(serialized);
  const fs = await FS.open(recipient.scope.root);
  if (
    recipient.scope.task !== bundle.recipient.task ||
    (await projectIdentity(fs)) !== bundle.recipient.checkout
  )
    throw new Error('Handoff belongs to a different recipient task or worktree.');
  const policy = await disclosurePolicy(fs.root);
  const files: (HandoffBody['files'][number] & { stale: boolean })[] = [];
  const indices = new Map<number, number>();
  const observed: string[] = [];
  for (const [index, row] of bundle.files.entries()) {
    if (!(await visible(recipient, fs, row.path, row.owner))) continue;
    const checksum = await recipient.boundary
      .execute(read(recipient, 'handoffs.inspect', [row.path]), async () =>
        hash((await fs.readBytes(row.path, 4 * 1024 * 1024)).data),
      )
      .catch(() => undefined);
    if (!checksum) continue;
    indices.set(index, files.length);
    files.push({ ...row, stale: checksum !== row.digest });
    observed.push(checksum);
  }
  const contracts: HandoffBody['contracts'] = [];
  for (const row of bundle.contracts) {
    const file = indices.get(row.file);
    if (
      file !== undefined &&
      !files[file]!.stale &&
      (await visible(recipient, fs, files[file]!.path, row.id))
    )
      contracts.push({ ...row, file });
  }
  const decisions: HandoffBody['decisions'] = [];
  for (const row of bundle.decisions) {
    const file = indices.get(row.file);
    if (file !== undefined && !files[file]!.stale && policy.allowsText(row.id))
      decisions.push({ ...row, file });
  }
  if ((await disclosurePolicy(fs.root)).revision !== policy.revision)
    throw new Error('Recipient disclosure changed. Inspect the handoff again.');
  const questions = bundle.questions.filter(policy.allowsText);
  const evidence = bundle.evidence.flatMap((index) => {
    const file = indices.get(index);
    return file !== undefined && !files[file]!.stale ? [file] : [];
  });
  const stale =
    bundle.recipient.revision !== recipient.scope.revision || files.some((row) => row.stale);
  const withheld = bundle.files.length - files.length;
  const source = policy.allowsText(bundle.source.goal)
    ? bundle.source
    : { ...bundle.source, goal: '[withheld]' };
  return {
    version: 1 as const,
    id: bundle.id,
    review: digest(
      JSON.stringify([
        bundle.id,
        recipient.scope.revision,
        policy.revision,
        files,
        observed,
        contracts,
        decisions,
        questions,
        evidence,
      ]),
    ),
    source,
    stale,
    withheld,
    files,
    contracts,
    decisions,
    questions,
    evidence,
    omitted: {
      files: bundle.omitted.files + withheld,
      contracts: bundle.omitted.contracts + bundle.contracts.length - contracts.length,
      decisions: bundle.omitted.decisions + bundle.decisions.length - decisions.length,
    },
    verified: false as const,
  };
}

export const refreshProjectHandoff = inspectProjectHandoff;

export async function acknowledgeProjectHandoff(
  serialized: string,
  review: string,
  recipient: HandoffParty,
) {
  const result = await inspectProjectHandoff(serialized, recipient);
  if (result.review !== review) throw new Error('Handoff changed. Inspect the current references.');
  const scope = recipient.scope;
  return recipient.boundary.execute(
    { scope, capability: 'write', action: 'handoffs.acknowledge', paths: ['.'] },
    async () => {
      const current = await inspectProjectHandoff(serialized, recipient);
      if (current.review !== review)
        throw new Error('Handoff changed. Inspect the current references.');
      const fs = await FS.open(scope.root);
      const base = await readJournal(fs, 'handoffs');
      const receipt = { id: result.id, review, task: scope.task, revision: scope.revision };
      if (!base.changes.some((row) => JSON.stringify(row) === JSON.stringify(receipt)))
        await recordCheckpoint(fs, base, [receipt], 'handoffs');
      return { id: result.id, review, acknowledged: true as const, verified: false as const };
    },
  );
}
