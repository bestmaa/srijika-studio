import { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import type { BackendTarget } from '../binding-plan.js';
import { catalog } from './catalog.js';
import { orderModules } from './definition.js';
import { digest } from './files.js';
import { moduleProviders } from './module-providers.js';
import { install, moduleTarget, planInstall, type AddOptions } from './planner.js';
import { featureRecipes, isFeatureRecipe, recipeSupport } from './recipes.js';
import { capability } from './support.js';

export const featureSets = {
  restaurant: featureRecipes.restaurant.modules,
} as const;

const access: Record<string, string[]> = {
  auth: ['owner setup', 'signed-in account'],
  roles: ['owner', 'own matrix'],
  audit: ['owner', 'audit.read', 'audit.purge'],
  settings: ['owner'],
  'file-upload': ['files.read', 'files.write', 'owner publish'],
  notifications: ['notifications.send', 'notifications.deliver', 'own inbox'],
  reporting: ['reports.read', 'reports.write'],
  inventory: ['inventory.read', 'inventory.write', 'owner catalog'],
  billing: ['owner'],
  payroll: ['owner'],
  payments: ['owner simulation', 'own payments'],
  messaging: ['signed-in sender', 'own inbox'],
  subscriptions: ['owner changes', 'own subscription'],
  leaderboard: ['owner scores', 'signed-in standings'],
  rewards: ['owner grants', 'own claims'],
  lobby: ['signed-in host', 'own room session'],
};

/** Machine-readable grants for the managed TypeScript routes. */
export function modulePermissionIds(name: string, target: BackendTarget) {
  return target === 'typescript'
    ? (access[name] ?? []).filter((value) => /^[a-z]+\.[a-z]+$/u.test(value))
    : [];
}

function selection(names: readonly string[]) {
  if (!names.length) throw new Error('Choose a feature recipe, feature set or module names.');
  const expanded = names.flatMap((name) =>
    isFeatureRecipe(name) ? [...featureRecipes[name].modules] : [name],
  );
  return [...new Set(expanded)].sort();
}

async function review(root: string, names: readonly string[], options: AddOptions) {
  const requested = selection(names);
  const recipes = recipeSupport().filter((recipe) => names.includes(recipe.name));
  const modules = orderModules(requested, catalog);
  const { selection: choice, api } = await moduleTarget(root, options);
  const target = choice?.target ?? 'typescript';
  const details = modules.map(({ name, version, resources, depends, page }) => ({
    name,
    version,
    depends,
    permissions: access[name] ?? [],
    resources: Object.keys(resources),
    implementation: capability(name, target),
    page: !!(options.ui && page && requested.includes(name)),
  }));
  const blockers: string[] = [];
  const providers: string[] = [];
  for (const { name, implementation } of details) {
    if (implementation.kind === 'unsupported')
      blockers.push('Unsupported ' + target + ' module: ' + name + '.');
    if (target === 'typescript') {
      if (['payments', 'messaging', 'subscriptions'].includes(name))
        providers.push(name + ' uses a local simulation. No external provider is connected.');
      if (name === 'file-upload')
        providers.push('File storage needs useProvider or SRIJIKA_FILE_ROOT at runtime.');
      if (name === 'notifications')
        providers.push(
          'External delivery needs useDelivery at runtime. Local inbox works independently.',
        );
      continue;
    }
    for (const binding of implementation.requires) {
      if (binding === 'builtin') continue;
      const fs = await SrijikaProjectFileSystem.open(api);
      try {
        await moduleProviders(fs, target, new Set([binding]), [name]);
        providers.push(name + ' uses ' + binding + ' in srijika.module-providers.json.');
      } catch (error) {
        blockers.push(
          error instanceof Error ? error.message : 'Cannot verify ' + binding + ' provider.',
        );
      }
    }
  }
  const summary = { target, requested, recipes, details, providers, blockers };
  if (blockers.length) return { summary, plan: null, planId: null };
  const plan = await planInstall(root, requested, options, catalog);
  if (plan.target !== target) throw new Error('Backend target changed during preview.');
  for (const file of plan.files)
    if (file.status === 'conflict') blockers.push('Resolve conflict: ' + file.path);
  return {
    summary,
    plan,
    planId: blockers.length ? null : digest(JSON.stringify([plan.planId, summary])),
  };
}

function preview({ summary, plan, planId }: Awaited<ReturnType<typeof review>>) {
  return {
    ...summary,
    planId,
    modules: plan?.modules ?? summary.details.map((item) => item.name),
    registration: plan?.registration ?? null,
    migration: plan?.migration ?? null,
    files: plan?.files.map(({ path, status, edited }) => ({ path, status, edited })) ?? [],
  };
}

export async function planFeatures(
  root: string,
  names: readonly string[],
  options: AddOptions = {},
) {
  return preview(await review(root, names, options));
}

export async function applyFeatures(
  root: string,
  names: readonly string[],
  id: string,
  options: AddOptions = {},
) {
  const checked = await review(root, names, options);
  if (!checked.planId || checked.planId !== id || !checked.plan)
    throw new Error('Stale or blocked feature plan. Preview changes again.');
  await install(root, checked.summary.requested, checked.plan.planId, options, catalog);
  return preview(checked);
}
