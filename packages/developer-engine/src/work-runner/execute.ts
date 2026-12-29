import { dirname, basename } from 'node:path';
import { withProductWriteClaim } from '../project-claims.js';
import { digest } from '../backend/modules/files.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { ProductWorkTask } from '../work-planner/index.js';
import type { WorkPolicyStore } from '../work-policy/index.js';
import {
  verifyProductWork,
  applyProductRepair,
  type ProductWorkProof,
} from '../work-verify/index.js';
import type { WorkReview, StarterHost } from './review.js';
import type { Handoff } from './state.js';

export class ProductCheckFailure extends Error {
  constructor(
    readonly task: string,
    readonly proof: ProductWorkProof,
  ) {
    super('Checks failed for ' + task + '. Review the compiler diagnostics before retrying.');
  }
}
async function inspectModules(preview: WorkReview, task: ProductWorkTask) {
  const fs = await SrijikaProjectFileSystem.open(preview.root);
  const { source } = await fs.readText('srijika.blueprint.lock.json', 512 * 1024);
  const lock = JSON.parse(source) as {
    definition?: string;
    modules?: WorkReview['plan']['modules'];
  };
  if (
    lock.definition !== preview.plan.blueprintRevision ||
    !Array.isArray(lock.modules) ||
    !task.modules.every((name) => {
      const pin = preview.plan.modules.find((item) => item.name === name);
      return (
        pin &&
        lock.modules?.some(
          (item) =>
            item.name === pin.name &&
            item.version === pin.version &&
            item.revision === pin.revision,
        )
      );
    })
  )
    throw new Error('Review the generated module pins.');
  return digest(source);
}
type Context = {
  host: StarterHost;
  preview: WorkReview;
  policy: WorkPolicyStore;
  signal?: AbortSignal | undefined;
};
export async function execute(task: ProductWorkTask, ctx: Context) {
  const { preview, host, signal, policy } = ctx;
  const { plan, root, blueprint, repair } = preview;
  signal?.throwIfAborted();
  const usage = { tokens: 0, costMicros: 0, priceSource: 'free' as const };
  const contextTokens = Math.ceil(Buffer.byteLength(JSON.stringify(task)) / 4);
  const allowed = await policy.reserve({
    operation: task.operation,
    task: task.id,
    approved: true,
    contextTokens,
    estimate: usage,
  });
  if (!allowed.allowed) throw new Error('Work policy blocked ' + task.id + ': ' + allowed.reason);
  const start = performance.now();
  let proof: ProductWorkProof | undefined;
  let evidence: string | undefined;
  try {
    await policy.start(allowed.id);
  } catch (error) {
    await policy.cancel(allowed.id).catch(() => undefined);
    throw error;
  }
  try {
    signal?.throwIfAborted();
    switch (task.operation) {
      case 'create': {
        if (!blueprint || !plan.blueprint) throw new Error('Missing starter approval.');
        const preset = plan.blueprint;
        await withProductWriteClaim(dirname(root), basename(root), true, preview.planId, () =>
          host.create(root, preset, host.version, blueprint, signal),
        );
        evidence = blueprint;
        break;
      }
      case 'inspect': {
        if (task.modules.length) evidence = await inspectModules(preview, task);
        else proof = await verifyProductWork(root, plan.changed.length ? plan.changed : undefined);
        break;
      }
      case 'repair': {
        proof = repair?.planId
          ? await withProductWriteClaim(root, repair.files[0]!, false, preview.planId, () =>
              applyProductRepair(root, repair.planId!),
            )
          : await verifyProductWork(root);
        break;
      }
      case 'verify': {
        proof = await verifyProductWork(root);
        if (proof.scope !== 'full') throw new Error('A complete check is required for delivery.');
        break;
      }
      default:
        throw new Error('Review this task manually.');
    }
  } finally {
    await policy.finish(allowed.id, { ...usage, durationMs: Math.ceil(performance.now() - start) });
  }
  if (proof && !proof.ok && !(task.operation === 'inspect' && repair?.planId))
    throw new ProductCheckFailure(task.id, proof);
  const result: Omit<Handoff, 'revision'> = {
    version: 1,
    id: task.id,
    evidence: evidence ?? digest(JSON.stringify(proof)),
    checks: proof?.checks.length ?? 0,
    tests: proof?.tests.length ?? 0,
    durationMs: Math.ceil(performance.now() - start),
  };
  return { result, proof, contextTokens };
}
