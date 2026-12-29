import { catalog } from '../backend/modules/catalog.js';
import { orderModules } from '../backend/modules/definition.js';
import { modulePermissionIds } from '../backend/modules/features.js';
import { featureRecipes, isFeatureRecipe } from '../backend/modules/recipes.js';
import { digest } from '../backend/impact.js';

export function resolveModules(required: readonly string[], additions: string[]) {
  const names = [...required, ...additions].flatMap((name) =>
    isFeatureRecipe(name) ? [...featureRecipes[name].modules] : [name],
  );
  const selected = orderModules([...new Set(names)], catalog);
  // Resolve again from the full sorted set so re-planning the expanded manifest is stable.
  return orderModules(selected.map((item) => item.name).sort(), catalog).map((item) => ({
    name: item.name,
    version: item.version,
    depends: [...item.depends],
    resources: Object.keys(item.resources).sort(),
    permissions: modulePermissionIds(item.name, 'typescript'),
    revision: digest(JSON.stringify(item)),
  }));
}
