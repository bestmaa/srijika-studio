import { isBuiltin } from 'node:module';
import { isSrijikaLibrarySpecifier } from '@srijika/architecture-rules';
import { digest } from '../backend/impact.js';
import { starterProfile } from '../browser/presets.js';
import { blueprintInput, parseBlueprintReference, type ProductBlueprint } from './manifest.js';
import { resolveModules } from './modules.js';
import { ownerPlan, validateIds } from './owners.js';

const business = {
  restaurant: { primary: 'orders', profile: 'restaurant', modules: ['restaurant'] },
  commerce: {
    primary: 'checkout',
    profile: 'e-commerce',
    modules: ['inventory-catalog', 'billing-ledger'],
  },
  crm: { primary: 'leads', profile: 'crm', modules: ['reporting'] },
  saas: { primary: 'subscriptions', profile: 'saas', modules: ['settings-crud', 'billing-ledger'] },
} as const;
const browserOwners = { vanilla: 'lantern', three: 'sculpture', phaser: 'trail' } as const;

function libraries(names: string[], engine: ProductBlueprint['engine']) {
  if (names.some((name) => !isSrijikaLibrarySpecifier(name) || isBuiltin(name)))
    throw new Error('Choose external package names or exact library subpaths.');
  const selected = new Set(names);
  if (engine !== 'vanilla') selected.add(engine);
  if (selected.size > 32)
    throw new Error('Choose up to 32 library specifiers including the engine.');
  return [...selected].sort();
}

function dashboards(names: string[] | undefined, service: boolean) {
  const apps = (names ?? (service ? ['admin'] : [])).sort();
  validateIds(apps);
  if (!service && apps.length)
    throw new Error('Browser blueprints cannot include service dashboards.');
  if (service && !apps.includes('admin'))
    throw new Error('Business blueprints require the admin dashboard.');
  if (apps.some((name) => ['api', 'next', 'react', 'react-dom'].includes(name)))
    throw new Error('Choose a nonreserved dashboard ID. The API is implicit.');
  return apps;
}

/** Resolve local capabilities only. Generation and any provider setup are separate steps. */
export function planProductBlueprint(input: unknown, expectedId?: string) {
  const spec = blueprintInput(input);
  const { id, target = 'typescript' } = spec;
  const preset = id === 'game' || id === 'custom' ? undefined : business[id];
  if (target !== 'typescript')
    throw new Error('Product starters currently require the TypeScript target.');
  const engine = spec.engine ?? (id === 'game' ? 'phaser' : 'vanilla');
  if ((preset && engine !== 'vanilla') || (id === 'game' && engine === 'three'))
    throw new Error('Unsupported browser engine for this blueprint.');
  const primaryOwner = preset?.primary ?? (id === 'game' ? 'trail' : browserOwners[engine]);
  const { owners, dependencies, ownerOrder } = ownerPlan(
    primaryOwner,
    spec.owners,
    spec.dependencies,
  );
  const apps = dashboards(spec.apps, !!preset);
  if (!preset && spec.modules?.length)
    throw new Error('Browser blueprints cannot install service modules.');
  validateIds(spec.modules ?? []);
  const modules = resolveModules(
    preset ? ['account', 'audit', ...preset.modules] : [],
    spec.modules ?? [],
  );
  if (preset) {
    const reserved = new Set([
      'recoverykeys',
      'orders',
      ...modules.flatMap((item) => item.resources),
    ]);
    for (const owner of owners)
      if (owner !== primaryOwner && reserved.has(owner.replaceAll('-', '_')))
        throw new Error('Blueprint owner conflicts with an existing resource: ' + owner + '.');
  }
  const reference = spec.reference && parseBlueprintReference(spec.reference);
  if (reference && (reference.blueprint !== id || reference.target !== target))
    throw new Error('Blueprint reference does not match this product and target.');
  const blueprint: ProductBlueprint = {
    version: 1,
    id,
    target,
    apps,
    modules: modules.map((item) => item.name),
    profile: spec.profile ?? preset?.profile ?? (id === 'game' ? 'game' : 'custom'),
    owners,
    dependencies,
    engine,
    libraries: libraries(spec.libraries ?? [], engine),
    ...(reference && { reference }),
  };
  if (Buffer.byteLength(JSON.stringify(blueprint, null, 2)) + 1 > 64 * 1024)
    throw new Error('Expanded blueprint exceeds 64 KiB.');
  const levels = id === 'game' || engine === 'phaser' ? ('grid-v2' as const) : null;
  const contracts = {
    version: 1 as const,
    productRules: 2 as const,
    workspace: preset ? (2 as const) : null,
    database: preset ? ('sqlite' as const) : null,
    browser: preset ? null : { ...starterProfile(engine), ...(levels && { levels }) },
    levels,
  };
  const verification = preset
    ? [
        'srijika backend check apps/api',
        'srijika workspace check . --strict',
        'pnpm --filter api test:product',
      ]
    : ['srijika check .', 'node --test'];
  const result = {
    version: 1 as const,
    blueprint,
    primaryOwner,
    ownerOrder,
    modules,
    contracts,
    verification,
  };
  const planId = digest(JSON.stringify(result));
  if (expectedId !== undefined && expectedId !== planId)
    throw new Error('Stale blueprint plan. Review the current plan before creating files.');
  return { id: planId, ...result };
}

export type ProductBlueprintPlan = ReturnType<typeof planProductBlueprint>;

/** Preserve key identity before JSON parsing can hide a conflicting override. */
export function parseProductBlueprintJson(text: string): ProductBlueprint {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 64 * 1024)
    throw new Error('Expected blueprint JSON up to 64 KiB.');
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('Invalid blueprint JSON.');
  }
  // Scan valid JSON strings as whole tokens so braces inside values are inert.
  const fields: Set<string>[] = [];
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/gu)) {
    if (token === '{') fields.push(new Set());
    else if (token === '}') fields.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1)) as string;
      const current = fields.at(-1)!;
      if (current.has(key))
        throw new Error('Duplicate blueprint field. Set each property only once.');
      current.add(key);
    }
  }
  return planProductBlueprint(input).blueprint;
}
