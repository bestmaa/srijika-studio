import { existsSync } from 'node:fs';
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { planBackendEdit } from '../src/backend/authoring.js';
import { compileBackend, inspectBackend } from '../src/backend/compiler.js';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { goGenerator } from '../src/backend/go-generator.js';
import { createBackendIR, serializeBackendIR } from '../src/backend/ir.js';
import { planBackendMigration } from '../src/backend/migrations.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';
import { tools } from './go-tools.js';
import { standalone } from './rust-service.js';

const example = fileURLToPath(new URL('../../../examples/go-orders/', import.meta.url));
const path = 'src/features/orders/orders.resource.go';
const ts = path.slice(0, -2) + 'ts';
const fixture = new URL('../../../tests/fixtures/backend/go-resource/' + path, import.meta.url);
const json = JSON.stringify({
  id: 'orders',
  fields: { id: { type: 'uuid', primary: true } },
  operations: { read: { policy: 'staff' } },
});
const wrap = (literal: string) => 'package orders\nconst Orders = \x60' + literal + '\x60\n';
const source = wrap(json);
const compile = (text: string) => compileBackend([{ path, source: text }]);

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'go-resource-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await Promise.all([
    cp(join(example, 'src'), join(root, 'src'), { recursive: true }),
    ...['go.mod', 'srijika.bindings.json'].map((file) =>
      copyFile(join(example, file), join(root, file)),
    ),
  ]);
  async function convert() {
    await rm(join(root, ts));
    await copyFile(fixture, join(root, path));
  }
  return { root, convert };
}

async function snapshot(root: string) {
  const entries = (await readdir(root)).sort();
  const [checked, migration, generated] = await Promise.all([
    inspectBackend(root, 'go'),
    planBackendMigration(root, { target: 'go', dryRun: true }),
    planBackendGeneration(root, goGenerator, 'go'),
  ]);
  expect((await readdir(root)).sort()).toEqual(entries);
  expect(checked.diagnostics).toEqual([]);
  const ir = createBackendIR(checked.model!);
  expect(ir.requirements.policies).toEqual(['staff']);
  expect(ir.requirements.actions).toEqual(['orders.cancel']);
  expect(ir.resources[0]?.fields['internal_note']?.private).toBe(true);
  expect(generated.manifest.locations['orders/field/internal_note']?.file).toBe(
    checked.model!.resources[0]?.file,
  );
  const artifacts = await exportBackend(root, undefined, { target: 'go', react: true });
  const files = await Promise.all(
    artifacts.files.map((file) => readFile(join(root, artifacts.directory, file), 'utf8')),
  );
  expect(files.join('')).not.toContain('internal_note');
  return {
    ir: serializeBackendIR(ir),
    bindings: checked.model!.bindings,
    artifacts,
    files,
    migration,
    generated: generated.manifest.files,
  };
}

it('converts the Go Orders project without changing the IR, grants, SQL, client or service', async () => {
  const { root, convert } = await project();
  const before = await snapshot(root);
  expect(before.migration.sql).toContain('internal_note');
  await convert();
  expect(await snapshot(root)).toEqual(before);
  await planBackendMigration(root, { target: 'go' });
  await rm(join(root, path));
  await copyFile(join(example, ts), join(root, ts));
  expect(await planBackendMigration(root, { target: 'go', dryRun: true })).toMatchObject({
    id: null,
    sql: '',
  });
});

it('connects the contract to its package and prevents a second owner during authoring', async () => {
  const { root, convert } = await project();
  await convert();
  const file = 'src/features/orders/summary.go';
  await writeFile(
    join(root, file),
    'package orders\nfunc Summary() string { return OrdersResource }\n',
  );
  const { graph } = await loadBackendImpact(root, undefined, 'go');
  const files = graph.nodes.filter((node) => node.id.startsWith('file/'));
  expect(files.filter((node) => node.location.file === path)).toMatchObject([
    { id: 'file/' + path, kind: 'contract' },
  ]);
  const sibling = files.find((node) => node.location.file === file)!;
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from: sibling.id,
      to: 'file/' + path,
      reason: 'Compiled in the same package',
    }),
  );
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from: 'file/' + path,
      to: 'orders',
      reason: 'Declares resource',
    }),
  );
  await expect(
    planBackendEdit(
      root,
      { resource: 'orders', field: 'note', flag: 'filter', enabled: false },
      { target: 'go', apiRoot: root },
    ),
  ).rejects.toThrow(/native resource/);
  expect(existsSync(join(root, ts))).toBe(false);
});

it('preserves Go field positions across CRLF, a Unicode prefix, and a TypeScript relation', () => {
  const field = '{"type":"uuid","references":"buyers.id"}';
  const prefix = 'package 店; const 商品 = /* 🍋 */ \x60';
  const literal = json.replace('"fields":{', '"fields":{"buyer":' + field + ',');
  const text = '// Header\r\n' + prefix + literal + '\x60;\r\n';
  const buyer = {
    path: 'src/features/buyers/buyers.resource.ts',
    source: 'export default ' + json.replace('orders', 'buyers') + ';',
  };
  const result = compileBackend([{ path, source: text }, buyer]);
  const baseline = compileBackend([{ path: ts, source: 'export default ' + literal + ';' }, buyer]);
  expect(result.diagnostics).toEqual([]);
  expect(result.model?.dependencies).toEqual([
    { from: 'orders/field/buyer', to: 'buyers/field/id' },
  ]);
  expect(createBackendIR(result.model!)).toEqual(createBackendIR(baseline.model!));
  const start = text.indexOf(field);
  expect(result.model?.locations['orders/field/buyer']).toEqual({
    file: path,
    start,
    end: start + field.length,
    line: 2,
    column: prefix.length + literal.indexOf(field) + 1,
  });
  expect(compile(text).diagnostics[0]).toMatchObject({
    code: 'backend/relation',
    file: path,
    start,
  });
});

it.each([
  ['keyword', source.replace('Orders', 'switch')],
  ['missing package separator', source.replace('\n', ' ')],
  ['implicit semicolon', source.replace('Orders', 'Orders\n')],
  ['unnamed constant', source.replace('Orders', '_')],
  ['reserved entry', source.replace('Orders', 'init')],
  ['variable', source.replace('const', 'var')],
  ['generator', '//go:generate echo ignored\n' + source],
  ['platform selection', '//go:build linux\n\n' + source],
  ['legacy selection', '// +build windows\n\n' + source],
  ['line directive', '/*line other.go:1*/' + source],
  ['function call', source.replace('\x60' + json + '\x60', 'generate()')],
  ['interpreted literal', source.replace('\x60' + json + '\x60', JSON.stringify(json))],
  ['concatenation', source.trimEnd() + ' + other'],
  ['second constant', source + 'const More = \x60{}\x60'],
  ['package initializer', source + 'func init() { panic("unexpected") }'],
  ['unfinished comment', source + '/*'],
  ['unfinished literal', source.slice(0, -2)],
  ['unpaired carriage return', source.replace('orders', 'ord\riers')],
  ['JSON comments', wrap(json.replace('{', '{/*comment*/'))],
  ['duplicate field', wrap(json.replace('"fields":', '"f\\u0069elds":{},"fields":'))],
  ['dynamic value', wrap(json.replace('"staff"', 'policy()'))],
  [
    'private writable field',
    wrap(
      json.replace('"fields":{', '"fields":{"pin":{"type":"text","private":true,"writable":true},'),
    ),
  ],
  ['invalid policy', wrap(json.replace('staff', 'staff.*'))],
  ['another owner', wrap(json.replace('orders', 'buyers'))],
])('rejects %s in a Go resource', (_, text) => {
  const result = compile(text);
  expect(result.model).toBeNull();
  expect(result.diagnostics[0]).toMatchObject({ file: path, code: 'backend/declaration' });
});

it.each(['orders_windows', 'orders_arm64', 'orders_linux_test'])(
  'rejects a Go filename that can disappear from a build for %s',
  (id) => {
    const file = path.replaceAll('orders', id);
    const result = compileBackend([{ path: file, source: source.replaceAll('orders', id) }]);
    expect(result.model).toBeNull();
    expect(result.diagnostics[0]?.message).toContain('platform-independent');
  },
);

it.each([
  [ts, 'export default ' + json + ';'],
  [ts.slice(0, -2) + 'rs', 'pub const RESOURCE: &str = r#"' + json + '"#;'],
])('rejects an additional owner in %s independent of input order', (file, text) => {
  const files = [
    { path, source },
    { path: file, source: text },
  ];
  const result = compileBackend(files);
  expect(result.model).toBeNull();
  expect(result.diagnostics[0]).toMatchObject({
    code: 'backend/declaration',
    file,
  });
  expect(result.diagnostics[0]?.message).toContain('Duplicate resource owner');
  expect(compileBackend(files.reverse())).toEqual(result);
});

it('does not run project code to resolve ambiguous declarations or bind missing policies', async () => {
  const { root, convert } = await project();
  const marker = join(root, 'unexpected');
  const injector =
    'import {writeFileSync} from "node:fs";\nwriteFileSync(' + JSON.stringify(marker) + ',"");\n';
  await writeFile(join(root, ts), injector + 'export default ' + json + ';');
  await copyFile(fixture, join(root, path));
  expect((await inspectBackend(root, 'go')).model).toBeNull();
  expect(existsSync(marker)).toBe(false);
  await convert();
  await writeFile(
    join(root, path),
    (await readFile(fixture, 'utf8')).replace('"staff"', '"missing"'),
  );
  const result = await inspectBackend(root, 'go');
  expect(result.model).toBeNull();
  expect(result.diagnostics[0]?.code).toBe('backend/bindings');
});

it('counts the Go wrapper and JSON against the same 28-line budget in both checks', async () => {
  const { root, convert } = await project();
  await convert();
  for (const count of [28, 29]) {
    const fields = Array.from(
      { length: count - 3 },
      (_, i) => '"v' + i + '":{"type":"text"},\n',
    ).join('');
    const text = '// Header\n\n' + wrap(json.replace('"fields":{', '"fields":{\n' + fields));
    await writeFile(join(root, path), text);
    const report = await inspectBackendArchitecture(root, 'go');
    const diagnostic = { file: path, line: 31, code: 'backend/line-limit' };
    for (const errors of [compile(text).diagnostics, report.diagnostics])
      expect(errors).toEqual(count === 28 ? [] : [expect.objectContaining(diagnostic)]);
  }
});

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1')(
  'compiles the Go declaration package and runs the generated service offline',
  async () => {
    const { root, convert } = await project();
    await convert();
    const plan = await planBackendGeneration(root, goGenerator, 'go');
    await applyBackendGeneration(root, plan.planId, goGenerator, 'go');
    const { format, go } = tools(root);
    await format(path);
    const env = { GOWORK: 'off' };
    await go(['test', './src/features/orders'], root, env);
    const bin = join(root, 'debug');
    await mkdir(bin);
    await go(['build', '-o', bin, './cmd/srijika-service'], join(root, plan.directory), env);
    await standalone(root, join(root, 'isolated'), async ({ send }) => {
      const request = { path: '/api/orders', method: 'POST', body: { note: 'Lunch', paid: false } };
      expect((await send(request)).status).toBe(403);
      const reply = await send({ ...request, headers: { authorization: 'Bearer demo' } });
      expect(reply).toMatchObject({ status: 201, body: { data: request.body } });
      expect(reply.body).not.toHaveProperty('data.internal_note');
    });
  },
  240_000,
);
