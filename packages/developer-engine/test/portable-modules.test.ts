import { expect, it } from 'vitest';
import {
  parsePortableModule,
  planPortableModules,
  type PortableModuleManifest,
} from '../src/backend/modules/portable/index.js';

const pin = (name: string, version = '1.0.0') => ({ name, version });
const file = (path: string, sha256 = 'a'.repeat(64)) => ({ path, sha256 });
function definition(name: string, changes: Partial<PortableModuleManifest> = {}) {
  return parsePortableModule({
    schemaVersion: 1,
    ...pin(name),
    targets: [{ target: 'typescript', requires: [] }],
    dependencies: [],
    files: [file('src/' + name + '.ts')],
    permissions: [],
    resources: [],
    setup: [],
    ...changes,
  });
}

it('accepts a scoped package with exact pins and keeps a separate data snapshot', () => {
  const manifest = {
    ...definition('invoices'),
    ...pin('@shop/invoices', '1.2.3-rc.1+dist.7'),
    targets: [
      { target: 'typescript', requires: [] },
      { target: 'go', requires: ['builtin', 'files'] },
      { target: 'rust', requires: ['delivery'] },
      { target: 'python', requires: ['cache', 'queue'] },
    ],
    dependencies: [pin('@shop/ledger')],
    resources: ['invoice_lines'],
    permissions: ['invoices.read', 'owner'],
    setup: ['Review local permissions.'],
  };
  const parsed = parsePortableModule(manifest);
  expect(parsed).toEqual(manifest);
  manifest.files.length = 0;
  expect(parsed.files).toHaveLength(1);
});

it('rejects non-data properties without running accessors', () => {
  let called = false;
  const entry = Object.defineProperty({}, 'path', {
    enumerable: true,
    get() {
      called = true;
      return 'src/ledger.ts';
    },
  });
  expect(() => parsePortableModule({ ...definition('ledger'), files: [entry] })).toThrow(/JSON/);
  expect(called).toBe(false);
});

it('rejects unsupported formats, unknown keys, bad values and repeated declarations', () => {
  const base = definition('invoices');
  const runtime = { target: 'go', requires: ['files'] };
  for (const changes of [
    { schemaVersion: 2 },
    { name: '@shop/../ledger' },
    { version: '^1.0.0' },
    { version: 'v1.2.3' },
    { version: '1.0.0-01' },
    { version: 1 },
    { install: 'run.js' },
    { dependencies: undefined },
    { dependencies: [pin('invoices')] },
    { dependencies: [pin('ledger'), pin('ledger', '2.0.0')] },
    { dependencies: [pin('ledger', '*')] },
    { dependencies: [{ ...pin('ledger'), url: 'local' }] },
    { targets: [] },
    { targets: [{ target: 'java', requires: [] }] },
    { targets: [{ ...runtime, script: 'run.js' }] },
    { targets: [runtime, { ...runtime, requires: [] }] },
    { targets: [{ ...runtime, requires: ['unknown'] }] },
    { targets: [{ ...runtime, requires: ['files', 'files'] }] },
    { files: [{ path: 'src/a.ts' }] },
    { files: [file('src/a.ts', 'z'.repeat(64))] },
    { files: [{ ...file('src/a.ts'), execute: true }] },
    { resources: ['ledger', 'ledger'] },
    { resources: ['ledger.items'] },
    { permissions: ['read.*'] },
    { permissions: ['owner', 'owner'] },
    { setup: [' '] },
    { setup: ['review\npermissions'] },
    { setup: ['x'.repeat(262144)] },
  ])
    expect(
      () => parsePortableModule({ ...base, ...changes }),
      JSON.stringify(Object.keys(changes)),
    ).toThrow();
});

it('rejects paths that cannot be owned safely on all hosts', () => {
  for (const path of [
    '',
    '/src/app.ts',
    'src//app.ts',
    'src/./app.ts',
    'src/../app.ts',
    'src\\app.ts',
    'C:/src/app.ts',
    'src/CON.ts',
    'src/aux',
    'src/index.',
    'src/',
    'src/.git/config',
    'node_modules/a.ts',
    'src/app.ts:meta',
    'src/app\u0000.ts',
  ])
    expect(() => definition('ledger', { files: [file(path)] }), path).toThrow(/path/);
  for (const path of ['src/app', 'src/App', 'src/App/main.ts']) {
    const files = [file(path), file('src/app', 'b'.repeat(64))];
    expect(() => definition('ledger', { files })).toThrow(/conflict|directory/);
  }
});

it('orders only the requested closure, with stable ordering under permutations', () => {
  const auth = definition('auth');
  const roles = definition('roles', { dependencies: [pin('auth')] });
  const ledger = definition('ledger', { dependencies: [pin('auth')] });
  const unrelated = definition('unrelated', {
    dependencies: [pin('absent')],
    targets: [{ target: 'go', requires: ['builtin'] }],
    files: auth.files,
  });
  const pins = [pin('roles'), pin('ledger')];
  const invoices = definition('invoices', { dependencies: pins });
  const catalog = [unrelated, invoices, auth, roles, ledger];
  const result = planPortableModules(catalog, ['roles', 'invoices', 'roles'], 'typescript');
  expect(result).toEqual({
    ok: true,
    target: 'typescript',
    modules: ['auth', 'ledger', 'roles', 'invoices'],
    diagnostics: [],
  });
  expect(invoices.dependencies).toEqual(pins);
  invoices.dependencies.reverse();
  expect(planPortableModules(catalog.reverse(), ['invoices', 'roles'], 'typescript')).toEqual(
    result,
  );
});

it('rejects ambiguous catalogs, cycles and absent roots without a partial order', () => {
  const a = definition('a', { dependencies: [pin('b')] });
  const b = definition('b', { dependencies: [pin('a')] });
  const plan = (catalog: PortableModuleManifest[], roots = ['a']) =>
    planPortableModules(catalog, roots, 'typescript');
  expect(plan([a, b])).toMatchObject({
    ok: false,
    modules: [],
    diagnostics: ['Module dependency cycle: a -> b -> a.'],
  });
  expect(plan([a, a]).diagnostics).toEqual(['Duplicate module identity: a.']);
  expect(plan([a, definition('a', { version: '2.0.0' })]).ok).toBe(false);
  expect(plan([b]).diagnostics).toEqual(['Missing module: a.']);
  expect(plan([b], []).ok).toBe(false);
  expect(plan([b], ['../b']).ok).toBe(false);
});

it('checks each edge even if another root already visited the pinned dependency', () => {
  const a = definition('a');
  const b = definition('b', { dependencies: [pin('a')] });
  const c = definition('c', { dependencies: [pin('a', '2.0.0'), pin('d')] });
  const plan = planPortableModules([a, b, c], ['b', 'c'], 'typescript');
  expect(plan.diagnostics).toEqual([
    'Conflicting pins for a: 1.0.0 and 2.0.0.',
    'c requires a@2.0.0, found 1.0.0.',
    'c requires d@1.0.0, missing.',
  ]);
  expect(plan.ok).toBe(false);
  expect(planPortableModules([c, b, a], ['c', 'b'], 'typescript')).toEqual(plan);
});

it('checks the selected runtime and bindings on transitive dependencies', () => {
  const ledger = definition('ledger', {
    targets: [{ target: 'go', requires: ['files', 'builtin'] }],
  });
  const invoices = definition('invoices', {
    dependencies: [pin('ledger')],
    targets: [
      { target: 'go', requires: [] },
      { target: 'python', requires: [] },
    ],
  });
  const catalog = [ledger, invoices];
  expect(planPortableModules(catalog, ['invoices'], 'python').diagnostics).toEqual([
    'ledger does not support python.',
  ]);
  expect(planPortableModules(catalog, ['invoices'], 'go', ['builtin']).diagnostics).toEqual([
    'ledger requires the files binding on go.',
  ]);
  expect(planPortableModules(catalog, ['invoices'], 'go', ['files', 'builtin']).ok).toBe(true);
  expect(planPortableModules(catalog, ['invoices'], 'go', ['unknown']).ok).toBe(false);
});

it('blocks shared files even with equal hashes, file-to-directory conflicts and shared resources', () => {
  const a = definition('a', {
    files: [file('src/main.ts'), file('src/lib')],
    resources: ['items'],
  });
  const b = definition('b', {
    files: [file('src/Main.ts'), file('src/lib/b.ts')],
    resources: ['items'],
  });
  const plan = planPortableModules([a, b], ['b', 'a'], 'typescript');
  expect(plan.diagnostics).toEqual([
    'File conflict at src/main.ts between a and b.',
    'Resource conflict at items between a and b.',
    'b needs a directory at src/lib, a file owned by a.',
  ]);
  expect(plan.modules).toEqual([]);
  expect(planPortableModules([b, a], ['a', 'b'], 'typescript')).toEqual(plan);
});
