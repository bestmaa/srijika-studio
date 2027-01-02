import { createHash } from 'node:crypto';
import {
  finishGuard,
  guardFeedback,
  guardRevision,
  saveGuardEvidence,
  type GuardOptions,
  type GuardEvidence,
} from '@srijika/developer-engine';
import { planGuardTests, runGuardTests } from './guard-tests.js';

export async function planGuard(root: string, options: GuardOptions) {
  const check = await guardFeedback(root, options);
  if (check.skipped) return { ...check, planId: null, tests: null };
  const paths = options.changed ?? [];
  const tests = check.policy.tests ? await planGuardTests(root, paths, check.revision) : null;
  if ((await guardRevision(root)) !== check.revision)
    throw new Error('Guard inputs changed. Review a fresh plan.');
  const planId = createHash('sha256')
    .update(
      JSON.stringify([
        'guard-verify-v1',
        check.policy.policyId,
        check.revision,
        paths,
        options.owner,
        check.scope,
        check.passed,
        tests?.planId,
        process.versions.node,
      ]),
    )
    .digest('hex');
  return {
    ...check,
    tests,
    planId,
    allowed: check.allowed && (!tests?.blocked.length || check.policy.mode === 'observe'),
  };
}

export async function verifyGuard(root: string, options: GuardOptions, approved: string) {
  const plan = await planGuard(root, options);
  if (plan.skipped || approved !== plan.planId)
    throw new Error('Guard plan is stale or disabled. Review guard plan first.');
  const { revision, policy, tests } = plan;
  const evidence: GuardEvidence = {
    revision,
    policyId: policy.policyId,
    architecture: plan.passed,
    tests: policy.tests ? 'missing' : 'not-required',
    count: 0,
    scope:
      plan.scope === 'affected' || tests?.scope === 'affected' || options.changed?.length
        ? 'affected'
        : 'full',
  };
  // Invalidate a previous success before starting code that could fail or be interrupted.
  await saveGuardEvidence(root, evidence);
  if (plan.passed && tests && !tests.blocked.length) {
    const result = await runGuardTests(root, options.changed ?? [], tests.planId);
    evidence.tests = result.status;
    evidence.count = result.count;
    if (result.scope === 'affected') evidence.scope = 'affected';
  }
  if ((await guardRevision(root)) !== revision)
    throw new Error('Inputs changed during Guard verification.');
  await saveGuardEvidence(root, evidence);
  const complete = await finishGuard(root, options);
  const passed =
    plan.passed && (!policy.tests || (evidence.tests === 'passed' && evidence.count > 0));
  const allowed =
    evidence.scope === 'full' ? complete.allowed : policy.mode === 'observe' || passed;
  return {
    allowed,
    passed,
    complete,
    evidence,
    diagnostics: plan.diagnostics,
    blocked: tests?.blocked ?? [],
  };
}
