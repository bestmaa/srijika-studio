import { expect, it } from 'vitest';
import { planProductBlueprint } from '../src/blueprints/index.js';
import {
  parseProductWorkJson,
  planProductWork as plan,
  type ProductWorkPlan,
} from '../src/work-planner/index.js';

const existing = { version: 1, project: 'existing' };
const fresh = { version: 1, project: 'new', blueprint: 'commerce' };
function graph(result: ProductWorkPlan) {
  const seen = new Set<string>();
  expect(result.tasks.length).toBeLessThanOrEqual(64);
  for (const task of result.tasks) {
    expect(seen.has(task.id)).toBe(false);
    for (const dependency of task.depends) expect(seen.has(dependency)).toBe(true);
    expect(new Set(task.depends).size).toBe(task.depends.length);
    seen.add(task.id);
  }
  const final = result.tasks.at(-1)!;
  expect(final).toMatchObject({ id: 'verify', operation: 'verify', approval: 'none' });
  seen.delete(final.id);
  expect(new Set(final.depends)).toEqual(seen);
}

it.each(['restaurant', 'commerce', 'crm', 'saas', 'game', 'custom'])(
  'uses the registered %s generator and pins its module selection',
  (blueprint) => {
    const result = plan({ ...fresh, blueprint });
    const generator = planProductBlueprint({ version: 1, id: blueprint });
    expect(result.blueprintRevision).toBe(generator.id);
    expect(result.modules).toEqual(
      generator.modules.map(({ name, version, revision }) => ({ name, version, revision })),
    );
    expect(result).toMatchObject({
      version: 1,
      mode: 'balanced',
      project: 'new',
      blueprint,
      changed: [],
      unresolved: [],
    });
    expect(result.tasks).toMatchObject([
      { operation: 'create', approval: 'required', capability: blueprint },
      { operation: 'verify', approval: 'none' },
    ]);
    graph(result);
    expect(result.id).toMatch(/^[a-f0-9]{64}$/u);
    expect(plan(result.goal)).toEqual(result);
  },
);

it('deduplicates work, preserves aliases, and follows requested and catalog prerequisites', () => {
  const requirements = [
    { id: 'stock', capability: 'inventory' },
    { id: 'stock', capability: 'inventory' },
    { id: 'warehouse', capability: 'inventory', depends: ['audit'] },
    { id: 'roles', capability: 'roles' },
    { id: 'audit', capability: 'audit' },
    { id: 'identity', capability: 'auth' },
    { id: 'review', capability: 'inspect', depends: ['warehouse', 'stock', 'warehouse'] },
    { id: 'site', capability: 'create' },
    { id: 'checkout', capability: 'commerce' },
    { id: 'confirm', capability: 'verify', depends: ['review'] },
  ];
  const input = { ...fresh, requirements };
  const original = structuredClone(input);
  const result = plan(input);
  expect(input).toEqual(original);
  graph(result);
  expect(result.unresolved).toEqual([]);
  expect(result.tasks.filter((t) => t.operation === 'create')).toHaveLength(1);
  expect(result.tasks.filter((t) => t.capability === 'inventory')).toHaveLength(1);
  const stock = result.tasks.find((t) => t.id === 'req-stock')!;
  expect(stock).toMatchObject({
    operation: 'inspect',
    approval: 'none',
    modules: ['auth', 'roles', 'inventory'],
  });
  expect(stock.depends).toEqual(['create', 'req-audit', 'req-identity', 'req-roles']);
  expect(result.tasks.find((t) => t.id === 'req-review')?.depends).toEqual(['create', 'req-stock']);
  expect(plan({ ...input, requirements: [...requirements].reverse() })).toEqual(result);
});

it('keeps unsupported capabilities, out-of-scope modules and unverified existing installs manual', () => {
  const requirements = [
    { id: 'login', capability: 'account' },
    { id: 'score', capability: 'leaderboard' },
    { id: 'sync', capability: 'offline-sync' },
  ];
  const result = plan({ ...fresh, requirements });
  expect(result.tasks.find((t) => t.id === 'req-login')).toMatchObject({
    operation: 'inspect',
    modules: ['auth', 'roles'],
  });
  expect(result.unresolved).toEqual(['req-score', 'req-sync']);
  const prior = plan({ ...existing, requirements });
  expect(prior.blueprint).toBeNull();
  expect(prior.tasks[0]).toMatchObject({ operation: 'inspect', approval: 'none', depends: [] });
  expect(prior.unresolved).toEqual(['req-login', 'req-score', 'req-sync']);
  for (const task of prior.tasks.filter((t) => prior.unresolved.includes(t.id))) {
    expect(task).toMatchObject({ operation: 'manual', approval: 'manual' });
    expect(task.reason).toBeTruthy();
  }
  graph(prior);
});

it('requires explicit repairs and honors the selected mode', () => {
  const requirements = [
    { id: 'fix', capability: 'repair' },
    { id: 'fix-alias', capability: 'repair' },
  ];
  expect(plan(existing).tasks.map((t) => t.operation)).toEqual(['inspect', 'verify']);
  for (const mode of ['balanced', 'deep']) {
    const result = plan({ ...existing, mode, requirements });
    expect(result.tasks[1]).toMatchObject({
      id: 'repair',
      operation: 'repair',
      approval: 'required',
    });
    graph(result);
  }
  const limited = plan({ ...existing, mode: 'economy', requirements });
  expect(limited.tasks[1]).toMatchObject({ id: 'repair', operation: 'manual', approval: 'manual' });
  expect(limited.unresolved).toEqual(['repair']);
});

it('replans after goal edits and normalizes path order without reading source', () => {
  const goal = { ...existing, changed: ['src/b.ts', 'src/a.ts', 'src/b.ts'], mode: 'deep' };
  const result = plan(goal);
  expect(result.changed).toEqual(['src/a.ts', 'src/b.ts']);
  expect(plan(parseProductWorkJson(JSON.stringify(goal)))).toEqual(result);
  expect(plan({ ...goal, changed: ['src/a.ts', 'src/b.ts'] })).toEqual(result);
  expect(plan({ ...goal, changed: ['src/c.ts'] }).id).not.toBe(result.id);
  expect(plan({ ...goal, mode: 'economy' }).id).not.toBe(result.id);
  expect(plan({ ...goal, requirements: [{ id: 'fix', capability: 'repair' }] }).id).not.toBe(
    result.id,
  );
});

it('rejects requirement cycles, missing prerequisites, and conflicts introduced by module or terminal ordering', () => {
  const auth = { id: 'login', capability: 'auth' };
  const roles = { id: 'permissions', capability: 'roles' };
  expect(() => plan({ ...fresh, requirements: [{ ...auth, depends: ['missing'] }] })).toThrow(
    /Missing/,
  );
  expect(() => plan({ ...fresh, requirements: [{ ...auth, depends: ['login'] }] })).toThrow(
    /cycle/,
  );
  expect(() =>
    plan({
      ...fresh,
      requirements: [
        { ...auth, depends: ['permissions'] },
        { ...roles, depends: ['login'] },
      ],
    }),
  ).toThrow(/cycle/);
  expect(() =>
    plan({ ...fresh, requirements: [{ ...auth, depends: ['permissions'] }, roles] }),
  ).toThrow(/cycle/);
  expect(() =>
    plan({
      ...fresh,
      requirements: [
        { ...auth, depends: ['done'] },
        { id: 'done', capability: 'verify' },
      ],
    }),
  ).toThrow(/cycle/);
  expect(() => plan({ ...fresh, requirements: [auth, { ...auth, capability: 'roles' }] })).toThrow(
    /Ambiguous/,
  );
});

it('bounds the dependency graph at 64 tasks', () => {
  const requirements = Array.from({ length: 62 }, (_, index) => ({
    id: 'task-' + index,
    capability: 'feature-' + index,
  }));
  const result = plan({ ...existing, requirements });
  expect(result.tasks).toHaveLength(64);
  graph(result);
  expect(() =>
    plan({ ...existing, requirements: [...requirements, { id: 'more', capability: 'another' }] }),
  ).toThrow(/62/);
});

it.each([
  { version: 1 },
  { version: 1, project: 'new' },
  { ...existing, blueprint: 'game' },
  { ...fresh, blueprint: 'unknown' },
  { ...fresh, changed: ['src/main.js'] },
  { ...existing, mode: 'auto' },
  { ...existing, command: 'install' },
  { ...existing, requirements: [{ id: 'test', capability: 'verify', command: 'install' }] },
  { ...existing, requirements: [{ id: 'test', capability: 'run --all' }] },
  { ...existing, changed: ['../other'] },
  { ...existing, changed: ['src/x.ts', 'src/X.ts'] },
  { ...existing, changed: ['/tmp/file.js'] },
  { ...existing, changed: ['src\\file.js'] },
  { ...existing, changed: ['.git/config'] },
  { ...existing, changed: ['src/con.js'] },
  { ...existing, changed: ['--help'] },
  { ...existing, changed: ['src/*.ts'] },
])('rejects unsafe or ambiguous goals %j', (goal) => expect(() => plan(goal)).toThrow());

it('rejects duplicate or escaped JSON keys, oversize files and active object properties', () => {
  expect(() =>
    parseProductWorkJson('{"version":1,"project":"new","\\u0070roject":"existing"}'),
  ).toThrow(/Duplicate/);
  expect(() => parseProductWorkJson(' '.repeat(65537))).toThrow(/64 KiB/);
  let invoked = false;
  expect(() =>
    plan({
      ...existing,
      get mode() {
        invoked = true;
        return 'deep';
      },
    }),
  ).toThrow();
  expect(invoked).toBe(false);
});
