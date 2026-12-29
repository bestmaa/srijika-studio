import { digest } from '../backend/modules/files.js';
import { planProductBlueprint } from '../blueprints/index.js';
import { workGraph } from './graph.js';
import { normalizeGoal } from './input.js';

export {
  parseProductWorkJson,
  productWorkSchema,
  type ProductWorkInput,
  type ProductWorkGoal,
  type ProductWorkRequirement,
} from './input.js';
export type { ProductWorkTask } from './graph.js';

/** Resolve local capabilities only. Source, destination and approval checks belong to the runner. */
export function planProductWork(input: unknown) {
  const goal = normalizeGoal(input);
  const starter = goal.blueprint
    ? planProductBlueprint({ version: 1, id: goal.blueprint })
    : undefined;
  const tasks = workGraph(goal, starter);
  const plan = {
    version: 1 as const,
    mode: goal.mode,
    project: goal.project,
    blueprint: goal.blueprint ?? null,
    blueprintRevision: starter?.id ?? null,
    modules:
      starter?.modules.map(({ name, version, revision }) => ({ name, version, revision })) ?? [],
    changed: goal.changed,
    tasks,
    unresolved: tasks.filter((task) => task.operation === 'manual').map((task) => task.id),
    goal,
  };
  return { ...plan, id: digest(JSON.stringify(plan)) };
}
export type ProductWorkPlan = ReturnType<typeof planProductWork>;
