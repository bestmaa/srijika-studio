import { catalog } from '../backend/modules/catalog.js';
import { isFeatureRecipe } from '../backend/modules/recipes.js';
import { resolveModules } from '../blueprints/modules.js';
import type { ProductBlueprintPlan } from '../blueprints/index.js';
import { workPolicy, type PolicyOperation } from '../work-policy/types.js';
import type { ProductWorkGoal } from './input.js';

export interface ProductWorkTask {
  id: string;
  operation: PolicyOperation;
  capability: string;
  approval: 'none' | 'required' | 'manual';
  depends: string[];
  modules: string[];
  reason: string;
}

function task(
  id: string,
  capability: string,
  operation: PolicyOperation,
  reason: string,
  modules: string[] = [],
): ProductWorkTask {
  const approval =
    operation === 'manual'
      ? 'manual'
      : operation === 'create' || operation === 'repair'
        ? 'required'
        : 'none';
  return { id, operation, capability, approval, depends: [], modules, reason };
}

function resolveTask(
  goal: ProductWorkGoal,
  starter: ProductBlueprintPlan | undefined,
  id: string,
  capability: string,
) {
  if (capability === 'inspect')
    return task(id, capability, 'inspect', 'Inspect the generated project.');
  if (capability === 'repair') {
    return workPolicy(goal.mode).operations.includes('repair')
      ? task('repair', capability, 'repair', 'Review the proposed compiler changes before writing.')
      : task('repair', capability, 'manual', 'The selected mode does not allow repairs.');
  }
  if (isFeatureRecipe(capability) || catalog.some((module) => module.name === capability)) {
    const modules = resolveModules([], [capability]).map((module) => module.name);
    if (starter && modules.every((name) => starter.blueprint.modules.includes(name)))
      return task(
        id,
        capability,
        'inspect',
        'Check the bundled module selection against the reviewed starter.',
        modules,
      );
    return task(
      id,
      capability,
      'manual',
      starter
        ? 'Review a separate module installation outside this starter.'
        : 'Confirm installed modules, target and permissions in the existing project.',
      modules,
    );
  }
  return task(
    id,
    capability,
    'manual',
    'No matching local operation. Review the requirement before continuing.',
  );
}

function ordered(tasks: Map<string, ProductWorkTask>) {
  const sorted: ProductWorkTask[] = [];
  const done = new Set<string>(),
    visiting = new Set<string>();
  function visit(id: string) {
    if (done.has(id)) return;
    if (visiting.has(id))
      throw new Error('Conflicting work dependencies form a cycle at ' + id + '.');
    const item = tasks.get(id)!;
    visiting.add(id);
    item.depends = [...new Set(item.depends)].sort();
    item.depends.forEach(visit);
    visiting.delete(id);
    done.add(id);
    sorted.push(item);
  }
  visit('verify');
  return sorted;
}

export function workGraph(goal: ProductWorkGoal, starter?: ProductBlueprintPlan) {
  const first = starter
    ? task(
        'create',
        starter.blueprint.id,
        'create',
        'Review the generator and destination before creating the project.',
        starter.blueprint.modules,
      )
    : task('inspect', 'inspect', 'inspect', 'Read the current project before planning changes.');
  const final = task(
    'verify',
    'verify',
    'verify',
    'Verify the final project after every prerequisite.',
  );
  const tasks = new Map([first, final].map((item) => [item.id, item]));
  const capabilities = new Map([first, final].map((item) => [item.capability, item]));
  if (starter) capabilities.set('create', first);
  const aliases = new Map<string, ProductWorkTask>();
  for (const { id, capability } of goal.requirements) {
    let item = capabilities.get(capability);
    if (!item) {
      item = resolveTask(goal, starter, 'req-' + id, capability);
      capabilities.set(capability, item);
      tasks.set(item.id, item);
      item.depends.push(first.id);
    }
    aliases.set(id, item);
  }
  for (const { id, depends } of goal.requirements) {
    const item = aliases.get(id)!;
    for (const name of depends) {
      const prerequisite = aliases.get(name)!;
      if (item !== prerequisite) item.depends.push(prerequisite.id);
    }
  }
  for (const item of tasks.values()) {
    if (item === final) continue;
    final.depends.push(item.id);
    if (item === first) continue;
    // Respect catalog prerequisites when both capabilities were explicitly requested.
    for (const module of item.modules) {
      const prior = capabilities.get(module);
      if (prior && prior !== item) item.depends.push(prior.id);
    }
  }
  return ordered(tasks);
}
