import { openWorkPolicy } from '../work-policy/index.js';
import type { ProductWorkProof } from '../work-verify/index.js';
import { execute } from './execute.js';
import { review, type StarterHost } from './review.js';
import { acquire, active, latest, revision, save } from './state.js';

export { ProductCheckFailure } from './execute.js';
export { previewProductWork, type StarterHost, type WorkReview } from './review.js';
export { productWorkStatus, cancelProductWork, type WorkCheckpoint } from './state.js';

export async function runProductWork(
  directory: string,
  goal: unknown,
  host: StarterHost,
  approval: string,
  options: { jobs?: number; signal?: AbortSignal } = {},
) {
  const jobs = options.jobs ?? 2;
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8)
    throw new Error('Choose between one and eight jobs.');
  if (!/^[a-f0-9]{64}$/u.test(approval)) throw new Error('Review and approve the exact work plan.');
  const { target, entry, preview } = await review(directory, goal, host, approval);
  const { plan, source, planId } = preview;
  const proofs: Record<string, ProductWorkProof> = {};
  let contextTokens = 0;
  if (entry && active(entry)) throw new Error('Work is in progress. Check status before retrying.');
  if (entry?.planId === planId && entry.revision === source && entry.state === 'completed')
    return { checkpoint: entry, reused: true, contextTokens, proofs };
  const row = await acquire(target, plan.id, host.version, planId, source, entry);
  try {
    while (row.state === 'running') {
      if (options.signal?.aborted || (await latest(target)).entry?.state === 'stopping') {
        row.state = 'cancelled';
        break;
      }
      const done = new Set(row.completed.map((h) => h.id));
      const pending = plan.tasks.filter((task) => !done.has(task.id));
      if (!pending.length) {
        row.state = 'completed';
        break;
      }
      const ready = pending.filter(
        (t) => t.depends.every((id) => done.has(id)) && t.operation !== 'manual',
      );
      if (!ready.length) {
        row.state = 'paused';
        row.pending = pending.map((t) => t.id);
        break;
      }
      const writer = ready.find((t) => t.operation === 'create' || t.operation === 'repair');
      const batch = writer ? [writer] : ready.slice(0, jobs);
      row.pending = batch.map((task) => task.id);
      row.peak = Math.max(row.peak, batch.length);
      await save(target, row);
      if (row.state !== 'running') break;
      if ((await revision(target)) !== row.revision)
        throw new Error('Work inputs changed. Review a fresh plan.');
      const policy = await openWorkPolicy({
        root: row.revision === 'vacant' ? target.anchor.root : target.root,
        revision: row.revision === 'vacant' ? planId : row.revision,
        mode: plan.mode,
        enforcement: 'managed',
      });
      const outcomes = await Promise.allSettled(
        batch.map((task) => execute(task, { host, preview, policy, signal: options.signal })),
      );
      const current = await revision(target);
      if (!writer && current !== row.revision)
        throw new Error('Project changed while checking work.');
      const failed = outcomes.find((result) => result.status === 'rejected');
      if (!failed) row.revision = current;
      for (const item of outcomes)
        if (item.status === 'fulfilled') {
          row.completed.push({ ...item.value.result, revision: current });
          contextTokens += item.value.contextTokens;
          if (item.value.proof) proofs[item.value.result.id] = item.value.proof;
        }
      if (failed) {
        row.pending = row.pending.filter((id) => !row.completed.some((done) => done.id === id));
        throw failed.reason;
      }
      row.pending = [];
      await save(target, row);
    }
    await save(target, row);
    return { checkpoint: row, reused: false, contextTokens, proofs };
  } catch (error) {
    row.state = options.signal?.aborted ? 'cancelled' : 'failed';
    await save(target, row);
    if (row.state !== 'cancelled') throw error;
    return { checkpoint: row, reused: false, contextTokens, proofs };
  }
}
