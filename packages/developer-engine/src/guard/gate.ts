import { disclosurePolicy } from '../disclosure.js';
import { guardClaimConflicts } from '../project-claims.js';
import { verifyProductWork } from '../work-verify/index.js';
import { guardRevision, readGuardMemory, type GuardEvidence } from './memory.js';
import { resolveGuardPolicy, type GuardPolicy } from './policy.js';

export interface GuardOptions {
  strict?: boolean;
  owner?: string;
  changed?: string[];
}

export function guardDecision(
  policy: GuardPolicy,
  revision: string,
  evidence: GuardEvidence | null,
  conflicts: number,
) {
  const reasons: string[] = [];
  if (policy.mode !== 'off') {
    if (conflicts) reasons.push('Resolve overlapping work or wait for the active claim to expire.');
    if (!evidence || evidence.revision !== revision || evidence.policyId !== policy.policyId)
      reasons.push('Verify the current revision and policy.');
    else {
      if (evidence.scope !== 'full') reasons.push('Run a full verification without changed paths.');
      if (!evidence.architecture) reasons.push('Correct the architecture diagnostics.');
      if (
        evidence.tests === 'failed' ||
        (policy.tests && (evidence.tests !== 'passed' || evidence.count < 1))
      )
        reasons.push('Run the required tests successfully.');
    }
  }
  const verified = policy.mode !== 'off' && reasons.length === 0;
  return {
    verified,
    allowed: policy.mode === 'off' || policy.mode === 'observe' || verified,
    reasons,
  };
}

export async function guardFeedback(root: string, options: GuardOptions = {}) {
  const policy = await resolveGuardPolicy(root, options.strict);
  if (policy.mode === 'off') return { policy, allowed: true, skipped: true as const };
  const changed = options.changed ?? [];
  if (changed.length > 64) throw new Error('Select at most 64 changed paths.');
  const revision = await guardRevision(root);
  const conflicts = await guardClaimConflicts(root, changed, options.owner);
  const proof = await verifyProductWork(root, changed);
  const privacy = await disclosurePolicy(root);
  const failures = proof.checks.flatMap((check) => check.diagnostics);
  const diagnostics = failures.slice(0, 8).map((d) => ({
    file: d.file.length <= 256 && privacy.allowsPath(d.file) ? d.file : '[withheld]',
    line: d.line,
    message: privacy.allowsText(d.message) ? d.message.slice(0, 240) : 'Review local diagnostics.',
  }));
  if (revision !== (await guardRevision(root)))
    throw new Error('Guard inputs changed during inspection. Check again.');
  const passed = proof.ok && conflicts === 0;
  return {
    policy,
    revision,
    skipped: false as const,
    allowed: passed || policy.mode === 'observe',
    passed,
    scope: proof.scope,
    reason: proof.reason,
    conflicts,
    diagnostics,
    omitted: failures.length - diagnostics.length,
    testsSelected: proof.tests.length,
    testsExecuted: false as const,
  };
}

export async function finishGuard(
  root: string,
  options: Pick<GuardOptions, 'strict' | 'owner'> = {},
) {
  const policy = await resolveGuardPolicy(root, options.strict);
  if (policy.mode === 'off')
    return { policy, allowed: true, verified: false, reasons: [], skipped: true };
  const memory = await readGuardMemory(root);
  const conflicts = await guardClaimConflicts(root, [], options.owner);
  const revision = await guardRevision(root);
  const decision = guardDecision(policy, revision, memory.evidence, conflicts);
  return { policy, revision, conflicts, stale: memory.stale, ...decision };
}
