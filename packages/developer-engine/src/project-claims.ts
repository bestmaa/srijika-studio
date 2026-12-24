import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { digest } from './backend/impact.js';
import {
  claimProject,
  claimScope,
  visibleScope,
  overlap,
  safeClaimPath,
  claimName,
  type ClaimProject,
  type Scope,
} from './claim-scope.js';
import { goalSnapshot } from './project-goals.js';
import { readJournal, recordCheckpoint } from './work-journal.js';

type Claim = {
  id: string;
  checkout: string;
  owner: string;
  goal: string;
  base: string;
  mode: 'read' | 'write';
  scope: Scope;
  created: number;
  expires: number;
};
type Change = { add?: Claim; remove?: string };

const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const name = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9_.-]{0,63}$/.test(value);
const validMode = (mode: unknown): mode is Claim['mode'] => mode === 'read' || mode === 'write';
const invalid = 'Invalid edit claims. Review local history.';
function validate(claim: Claim) {
  const { scope } = claim;
  if (
    !hash(claim.id) ||
    !hash(claim.checkout) ||
    !hash(claim.base) ||
    !name(claim.owner) ||
    !name(claim.goal) ||
    !validMode(claim.mode) ||
    !Number.isSafeInteger(claim.created) ||
    !Number.isSafeInteger(claim.expires) ||
    claim.created >= claim.expires ||
    claim.expires - claim.created > 86400000 ||
    !scope ||
    !safeClaimPath(scope.path) ||
    typeof scope.generated !== 'boolean' ||
    (scope.symbol !== undefined && !claimName(scope.symbol)) ||
    !Array.isArray(scope.targets) ||
    !scope.targets.length ||
    scope.targets.length > 16 ||
    !scope.targets.every(
      (row) =>
        safeClaimPath(row.file) &&
        (scope.symbol ? claimName(row.member) : row.member === undefined),
    )
  )
    throw new Error(invalid);
}

function current(changes: unknown[]) {
  const claims = new Map<string, Claim>();
  for (const raw of changes) {
    if (!raw || typeof raw !== 'object') throw new Error(invalid);
    const { add, remove } = raw as Change;
    if (!add && !remove) throw new Error(invalid);
    if (remove !== undefined && (!hash(remove) || !claims.delete(remove))) throw new Error(invalid);
    if (add !== undefined) {
      validate(add);
      if (claims.has(add.id)) throw new Error(invalid);
      claims.set(add.id, add);
    }
  }
  const now = Date.now();
  return [...claims.values()].filter((c) => c.expires > now);
}

type Save = (change: Change) => Promise<void>;

// A competing append wins the sequence slot. Re-read all scopes before retrying.
async function transaction<T>(
  root: string,
  run: (p: ClaimProject, claims: Claim[], save: Save) => Promise<T>,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      const project = await claimProject(root);
      const checkpoint = await readJournal(project.ledger, 'claims');
      return await run(project, current(checkpoint.changes), async (change) => {
        if (change.add) validate(change.add);
        await recordCheckpoint(project.ledger, checkpoint, [change], 'claims');
      });
    } catch (error) {
      if (
        attempt >= 12 ||
        !(error instanceof Error) ||
        !/checkpoint changed|changed while Srijika was (?:scanning|reading|opening)/.test(
          error.message,
        )
      )
        throw error;
      await sleep(Math.min(100, (attempt + 1) * 8));
    }
  }
}

function checkLabel(p: ClaimProject, value: string) {
  if (!name(value) || !p.policy.allowsText(value))
    throw new Error('Use a short public owner name or goal ID.');
}

async function active(project: ClaimProject, base: string, ...ids: string[]) {
  const snapshot = await goalSnapshot(project.fs.root);
  if (!hash(base) || snapshot.revision !== base)
    throw new Error('Stale claim base. Revalidate the project goal.');
  for (const id of ids) {
    checkLabel(project, id);
    if (!snapshot.goals.some((g) => g.id === id && g.revision === base && g.state === 'active'))
      throw new Error('Choose an active goal at the reviewed source revision.');
  }
  return snapshot.sequence;
}

async function summary(p: ClaimProject, c: Claim) {
  const { id, mode, owner, goal, expires, base } = c;
  const local = c.checkout === p.checkout;
  const visible = local && (await visibleScope(p, c.scope));
  return {
    id,
    mode,
    expires,
    base,
    local,
    owner: p.policy.allowsText(owner) ? owner : '[withheld]',
    goal: local && p.policy.allowsText(goal) ? goal : '[withheld]',
    path: visible ? c.scope.path : '[withheld]',
    ...(visible && c.scope.symbol && { symbol: c.scope.symbol }),
    generated: c.scope.generated,
  };
}

export interface ClaimRequest {
  goal: string;
  owner: string;
  base: string;
  path: string;
  output?: boolean;
  symbol?: string;
  mode?: 'read' | 'write';
  ttl?: number;
}

export async function acquireClaim(root: string, request: ClaimRequest) {
  const { goal, owner, base, path, output = false, symbol, mode = 'write', ttl = 900 } = request;
  if (!validMode(mode) || !Number.isSafeInteger(ttl) || ttl < 1 || ttl > 86400)
    throw new Error('Use read or write and a lifetime of 1 to 86400 seconds.');
  return transaction(root, async (p, claims, save) => {
    checkLabel(p, owner);
    const scope = await claimScope(p, path, output, symbol);
    await active(p, base, goal);
    const conflicts = [];
    for (const existing of claims) {
      if (existing.expires <= Date.now() || (mode === 'read' && existing.mode === 'read')) continue;
      const reason = overlap(scope, existing.scope);
      if (reason) conflicts.push({ ...(await summary(p, existing)), reason });
    }
    if (conflicts.length) return { acquired: false as const, path: scope.path, conflicts };
    if (claims.length >= 128) throw new Error('At most 128 active claims per repository.');
    const created = Date.now();
    const add: Claim = {
      id: digest(randomUUID()),
      checkout: p.checkout,
      owner,
      goal,
      base,
      scope,
      mode,
      created,
      expires: created + ttl * 1000,
    };
    await save({ add });
    return { acquired: true as const, claim: await summary(p, add) };
  });
}

export async function listClaims(root: string) {
  return transaction(root, async (p, claims) => {
    const { revision, goals } = await goalSnapshot(p.fs.root);
    return {
      revision,
      claims: await Promise.all(
        claims.map(async (c) => ({
          ...(await summary(p, c)),
          stale:
            c.checkout !== p.checkout
              ? null
              : c.base !== revision ||
                !goals.some(
                  (g) => g.id === c.goal && g.revision === revision && g.state === 'active',
                ),
        })),
      ),
    };
  });
}

function owned(p: ClaimProject, claims: Claim[], id: string, owner: string) {
  const prior = claims.find((c) => c.id === id && c.checkout === p.checkout && c.owner === owner);
  if (!prior) throw new Error('Choose a current claim owned by this name and checkout.');
  return prior;
}

export async function releaseClaim(root: string, id: string, owner: string) {
  return transaction(root, async (p, claims, save) => {
    owned(p, claims, id, owner);
    await save({ remove: id });
    return { released: id };
  });
}

export async function handoffClaim(
  root: string,
  id: string,
  owner: string,
  to: string,
  goal: string,
  base: string,
  approval?: string,
) {
  return transaction(root, async (p, claims, save) => {
    const prior = owned(p, claims, id, owner);
    checkLabel(p, owner);
    checkLabel(p, to);
    if (owner === to || prior.base !== base)
      throw new Error('Choose another owner at the current claim base.');
    const scope = await claimScope(p, prior.scope.path, prior.scope.generated, prior.scope.symbol);
    if (JSON.stringify(scope) !== JSON.stringify(prior.scope))
      throw new Error('Claim scope changed.');
    const sequence = await active(p, base, prior.goal, goal);
    if (prior.expires <= Date.now()) throw new Error('Claim expired. Acquire a new claim.');
    const review = digest(JSON.stringify([prior, to, goal, sequence, p.policy.revision]));
    if (approval === undefined)
      return { transferred: false as const, review, from: await summary(p, prior), to, goal };
    if (approval !== review) throw new Error('Repeat the handoff preview before approving.');
    const add = { ...prior, id: digest(randomUUID()), owner: to, goal };
    await save({ remove: id, add });
    return { transferred: true as const, claim: await summary(p, add) };
  });
}
