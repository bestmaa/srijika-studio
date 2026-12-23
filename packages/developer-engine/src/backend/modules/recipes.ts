import { catalog } from './catalog.js';
import { orderModules } from './definition.js';
import { moduleSupport } from './support.js';

interface RecipeDefinition {
  title: string;
  description: string;
  modules: readonly string[];
  setup: readonly string[];
}

export const featureRecipes = {
  account: {
    title: 'Account and roles',
    description: 'Owner setup, sign-in, account management and permission grants.',
    modules: ['auth', 'roles'],
    setup: ['Initialize the first owner and configure session handling for your host.'],
  },
  'settings-crud': {
    title: 'Settings editor',
    description: 'Read, create, update and reset entries in the fixed branding settings schema.',
    modules: ['settings'],
    setup: ['Initialize the first owner. A TypeScript workspace can include an appearance page.'],
  },
  'inventory-catalog': {
    title: 'Inventory and stock catalog',
    description:
      'Register stock items, units and locations, then read balances and track movements.',
    modules: ['inventory'],
    setup: ['Initialize the first owner and assign inventory permissions by location.'],
  },
  'billing-ledger': {
    title: 'Billing ledger',
    description: 'Record unique sales tickets and review the local billing ledger.',
    modules: ['billing'],
    setup: [
      'Initialize the first owner. Payment processing and tax calculation need application code.',
    ],
  },
  restaurant: {
    title: 'Restaurant operations',
    description: 'Stock operations, notifications, billing and payroll records.',
    modules: ['inventory', 'notifications', 'billing', 'payroll'],
    setup: [
      'Initialize the first owner and assign inventory and notification permissions.',
      'Configure an external notification provider if external delivery is required.',
    ],
  },
} as const satisfies Record<string, RecipeDefinition>;

export type FeatureRecipe = keyof typeof featureRecipes;

export function isFeatureRecipe(name: string): name is FeatureRecipe {
  return Object.hasOwn(featureRecipes, name);
}

export function recipeSupport() {
  const modules = moduleSupport();
  return Object.entries(featureRecipes).map(([name, recipe]) => {
    const ordered = orderModules([...recipe.modules], catalog);
    const prerequisites = ordered
      .filter((item) => !(recipe.modules as readonly string[]).includes(item.name))
      .map((item) => item.name);
    const targets = (['typescript', 'go', 'rust', 'python'] as const).map((target) => {
      const selected = ordered.map((item) => ({
        name: item.name,
        ...modules.find((module) => module.name === item.name)!.targets[target],
      }));
      const unsupported = selected
        .filter((item) => item.kind === 'unsupported')
        .map((item) => item.name);
      return [
        target,
        {
          available: !unsupported.length,
          unsupported,
          requires: [...new Set(selected.flatMap((item) => [...item.requires]))],
          uiModules: selected
            .filter((item) => item.ui && (recipe.modules as readonly string[]).includes(item.name))
            .map((item) => item.name),
        },
      ] as const;
    });
    return {
      name,
      ...recipe,
      prerequisites,
      targets: Object.fromEntries(targets),
    };
  });
}
