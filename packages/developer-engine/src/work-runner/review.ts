import { digest } from '../backend/modules/files.js';
import { planProductWork } from '../work-planner/index.js';
import { previewProductRepair } from '../work-verify/index.js';
import { workPolicy } from '../work-policy/index.js';
import { checkout, latest, revision } from './state.js';

export interface StarterHost {
  version: string;
  preview(
    root: string,
    preset: string,
    version: string,
  ): Promise<{ planId: string; plan: { id: string } }>;
  create(
    root: string,
    preset: string,
    version: string,
    approved: string,
    signal?: AbortSignal,
  ): Promise<unknown>;
}
export async function review(
  directory: string,
  goal: unknown,
  host: StarterHost,
  approval?: string,
) {
  const plan = planProductWork(goal);
  const target = await checkout(directory);
  const { entry } = await latest(target);
  const source = await revision(target);
  const resume =
    entry &&
    entry.graph === plan.id &&
    entry.generator === host.version &&
    entry.revision === source &&
    (!approval || approval === entry.planId) &&
    entry.completed.length > 0
      ? entry
      : undefined;
  const created = resume?.completed.some((c) => c.id === 'create');
  const repaired = resume?.completed.some((c) => c.id === 'repair');
  if (plan.project === 'existing' && source === 'vacant')
    throw new Error('Choose an existing project.');
  if (plan.project === 'new' && !created && source !== 'vacant' && entry?.graph === plan.id)
    throw new Error(
      'Destination exists after a change or interruption. Preserve the files, inspect the diff and review a new goal with project set to existing.',
    );
  const starter =
    plan.blueprint && !created
      ? await host.preview(target.root, plan.blueprint, host.version)
      : null;
  if (starter && (starter.plan.id !== plan.blueprintRevision || source !== 'vacant'))
    throw new Error('Project creation inputs changed.');
  const repair =
    plan.project === 'existing' && !repaired && plan.tasks.some((t) => t.operation === 'repair')
      ? await previewProductRepair(target.root)
      : null;
  if ((await revision(target)) !== source) throw new Error('Project changed during review.');
  const blueprint = starter?.planId ?? null;
  const proposed = digest(
    JSON.stringify([target.key, plan.id, host.version, source, blueprint, repair?.planId ?? null]),
  );
  const planId = resume && (created || repaired) ? resume.planId : proposed;
  if (approval !== undefined && planId !== approval)
    throw new Error('Work approval is stale. Review the plan again.');
  const preview = {
    version: 1 as const,
    planId,
    root: target.root,
    source,
    plan,
    policy: workPolicy(plan.mode),
    generator: host.version,
    blueprint,
    repair,
    resumed: resume?.completed.map((h) => h.id) ?? [],
  };
  return { target, entry, preview };
}
export async function previewProductWork(directory: string, goal: unknown, host: StarterHost) {
  return (await review(directory, goal, host)).preview;
}
export type WorkReview = Awaited<ReturnType<typeof previewProductWork>>;
