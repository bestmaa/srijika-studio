import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import {
  parseProductBlueprintJson,
  parseBlueprintReference,
  planProductBlueprint as plan,
} from '../src/blueprints/index.js';

const shop = { version: 1, id: 'restaurant' };
it.each([
  ['restaurant', 'orders', 'restaurant', ['billing', 'inventory', 'notifications', 'payroll']],
  ['commerce', 'checkout', 'e-commerce', ['billing', 'inventory']],
  ['crm', 'leads', 'crm', ['reporting']],
  ['saas', 'subscriptions', 'saas', ['billing', 'settings']],
] as const)('expands %s into stable versioned capabilities', (id, owner, profile, modules) => {
  const result = plan({ version: 1, id });
  expect(result).toMatchObject({
    version: 1,
    primaryOwner: owner,
    ownerOrder: [owner],
    blueprint: {
      version: 1,
      id,
      profile,
      apps: ['admin'],
      modules: ['auth', 'roles', 'audit', ...modules],
      target: 'typescript',
    },
    contracts: { workspace: 2, database: 'sqlite', browser: null, productRules: 2 },
  });
  expect(result.id).toMatch(/^[0-9a-f]{64}$/u);
  for (const [index, item] of result.modules.entries()) {
    expect(item.version).toBeGreaterThan(0);
    expect(item.revision).toMatch(/^[0-9a-f]{64}$/u);
    for (const name of item.depends)
      expect(result.blueprint.modules.slice(0, index)).toContain(name);
  }
  expect(plan(result.blueprint, result.id)).toEqual(result);
  expect(result.verification).toContain('pnpm --filter api test:product');
});

it('canonicalizes dependencies and rejects stale approvals without mutating inputs', () => {
  const input = {
    ...shop,
    owners: ['orders', 'stock', 'menu'],
    dependencies: { orders: ['stock', 'menu'], menu: ['stock'] },
    apps: ['storefront', 'admin'],
    modules: ['settings-crud', 'notifications'],
    libraries: ['@shop/maps/legend', 'zod'],
    profile: 'saas',
  };
  const original = structuredClone(input);
  const result = plan(input);
  expect(input).toEqual(original);
  expect(result.ownerOrder).toEqual(['stock', 'menu', 'orders']);
  expect(result.blueprint.modules).toContain('settings');
  expect(result.modules.find((item) => item.name === 'inventory')?.permissions).toContain(
    'inventory.write',
  );
  expect(
    plan({
      ...input,
      owners: ['stock', 'menu', 'orders'],
      apps: ['admin', 'storefront'],
      libraries: ['zod', '@shop/maps/legend'],
      modules: ['settings'],
      dependencies: { menu: ['stock'], orders: ['menu', 'stock'] },
    }),
  ).toEqual(result);
  expect(plan(result.blueprint, result.id)).toEqual(result);
  expect(() => plan({ ...input, profile: 'api' }, result.id)).toThrow(/Stale/);
  expect(() => plan(input, '')).toThrow(/Stale/);
  const before = result.id;
  result.modules[0]!.depends.push('unexpected');
  result.blueprint.owners.pop();
  expect(plan(input).id).toBe(before);
});

it.each([
  ['game', 'phaser', 'trail'],
  ['game', 'vanilla', 'trail'],
  ['custom', 'vanilla', 'lantern'],
  ['custom', 'three', 'sculpture'],
  ['custom', 'phaser', 'trail'],
] as const)('selects the %s / %s browser contract and required owner', (id, engine, owner) => {
  const result = plan({
    version: 1,
    id,
    engine,
    owners: [owner, 'hud'],
    dependencies: { hud: [owner] },
  });
  const levels = engine === 'phaser' || id === 'game' ? 'grid-v1' : null;
  expect(result.blueprint).toMatchObject({
    apps: [],
    modules: [],
    engine,
    libraries: engine === 'vanilla' ? [] : [engine],
  });
  expect(result.contracts).toMatchObject({
    workspace: null,
    database: null,
    browser: { version: 1 },
    levels,
  });
  if (levels) expect(result.contracts.browser?.levels).toBe(levels);
  expect(result.ownerOrder).toEqual([owner, 'hud']);
  expect(plan(result.blueprint)).toEqual(result);
});

it('rejects unknown capabilities, incompatible runtimes, cycles and unsafe or conflicting paths', () => {
  for (const input of [
    null,
    {},
    'restaurant',
    { ...shop, version: 2 },
    ...[
      { id: 'missing' },
      { target: 'python' },
      { target: 'rust' },
      { target: 'go' },
      { target: 'other' },
      { apps: [] },
      { apps: ['admin', 'api'] },
      { apps: ['admin', 'admin'] },
      { apps: ['admin', 'next'] },
      { apps: ['admin', '../seller'] },
      { apps: ['admin', 'C:\\Temp'] },
      { modules: ['unknown'] },
      { modules: ['inventory', 'inventory'] },
      { owners: ['stock'] },
      { owners: ['orders', 'con'] },
      { owners: ['orders', 'accounts'] },
      { owners: ['orders', 'billing-entries'] },
      { owners: ['orders', 'recoverykeys'] },
      { owners: ['orders', '../out'] },
      { owners: ['orders', 'dist'] },
      { owners: ['orders', 'a'.repeat(41)] },
      { owners: ['orders', 'orders'] },
      { dependencies: { orders: ['missing'] } },
      { dependencies: { missing: [] } },
      { dependencies: { orders: ['orders'] } },
      { owners: ['orders', 'menu'], dependencies: { orders: ['menu'], menu: ['orders'] } },
      { profile: 'unknown' },
      { engine: 'three' },
      { libraries: ['file:pkg'] },
      { libraries: ['@shop/maps/../maps'] },
      { libraries: ['https://example.invalid/'] },
      { libraries: ['node:fs'] },
      { libraries: ['ui', 'ui'] },
      { id: 'game', engine: 'three' },
      { id: 'game', modules: ['inventory'] },
      { id: 'custom', apps: ['admin'] },
      { id: 'custom', engine: 'arbitrary' },
      { command: 'run' },
      { verification: ['run'] },
      { setup: ['download'] },
    ].map((fields) => ({ ...shop, ...fields })),
  ])
    expect(() => plan(input), JSON.stringify(input)).toThrow();
});

it('never invokes getters or input callbacks and rejects oversized data', () => {
  let invoked = false;
  const bad = () => {
    invoked = true;
    return 'game';
  };
  expect(() =>
    plan({
      ...shop,
      get id() {
        return bad();
      },
    }),
  ).toThrow(/plain JSON/);
  expect(() => plan({ ...shop, modules: [bad] })).toThrow(/plain JSON/);
  expect(() => plan({ ...shop, libraries: ['a'.repeat(65536)] })).toThrow(/64 KiB/);
  expect(invoked).toBe(false);
});

it('round trips the portable reference as reviewed metadata without installing its packages', async () => {
  const fixture: unknown = JSON.parse(
    await readFile(new URL('./fixtures/blueprint-v1.json', import.meta.url), 'utf8'),
  );
  const reference = parseBlueprintReference(fixture);
  expect(reference).toEqual(fixture);
  const result = plan({ ...shop, reference });
  expect(result.blueprint.reference).toEqual(reference);
  expect(plan(result.blueprint)).toEqual(result);
  expect(result.id).not.toBe(plan(shop).id);
  expect(result.blueprint.modules).not.toContain('@shop/inventory');
  expect(() => plan({ ...shop, id: 'saas', reference })).toThrow(/does not match/);
  for (const target of ['python', 'rust', 'go']) {
    const native = parseBlueprintReference({ ...reference, target });
    expect(native.target).toBe(target);
    expect(() => plan({ ...shop, reference: native })).toThrow(/does not match/);
  }
  const pin = reference.modules[0]!;
  for (const fields of [
    { schemaVersion: 2 },
    { blueprint: 'unknown' },
    { target: 'other' },
    { bindings: ['shell'] },
    { bindings: ['builtin', 'builtin'] },
    { modules: [] },
    { modules: [pin, pin] },
    { modules: [{ ...pin, name: '../outside' }] },
    { modules: [{ ...pin, version: '^1.0.0' }] },
    { modules: [{ ...pin, version: '1.0.0-01' }] },
    { modules: [{ ...pin, extra: true }] },
    { url: 'https://example.invalid/' },
  ])
    expect(() => parseBlueprintReference({ ...reference, ...fields })).toThrow();
});

it('rejects duplicate or malformed keys at any manifest depth before review', () => {
  expect(parseProductBlueprintJson(JSON.stringify(shop))).toEqual(plan(shop).blueprint);
  expect(() => parseProductBlueprintJson('{"version":1,"id":"game","id":"crm"}')).toThrow(
    /Duplicate/,
  );
  expect(() =>
    parseProductBlueprintJson(
      '{"version":1,"id":"restaurant","dependencies":{"orders":[],"ord\\u0065rs":[]}}',
    ),
  ).toThrow(/Duplicate/);
  expect(() => parseProductBlueprintJson('{')).toThrow(/JSON/);
  expect(() => parseProductBlueprintJson(' '.repeat(65537))).toThrow(/64 KiB/);
  expect(() =>
    parseProductBlueprintJson('{"version":1,"id":"restaurant","libraries":["{ } :"]}'),
  ).toThrow(/library/);
});
