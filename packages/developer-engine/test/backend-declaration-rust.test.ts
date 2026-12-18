import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { planBackendEdit } from '../src/backend/authoring.js';
import { compileBackend, inspectBackend } from '../src/backend/compiler.js';
import { exportBackend } from '../src/backend/export.js';
import { planBackendGeneration } from '../src/backend/generation.js';
import { createBackendIR } from '../src/backend/ir.js';
import { planBackendMigration } from '../src/backend/migrations.js';
import { databaseSchema, planDatabase } from '../src/backend/postgres-plan.js';
import { publicContract } from '../src/backend/public-contract.js';
import { rustGenerator } from '../src/backend/rust-generator.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';

const path = 'src/features/orders/orders.resource.rs';
const original = path.slice(0, -2) + 'ts';
const body =
  '{"id":"orders","fields":{"id":{"type":"uuid","primary":true}},"operations":{"read":{"policy":"staff"}}}';
const wrap = (json: string) => 'pub const RESOURCE: &str = r#"' + json + '"#;';
const source = wrap(body);

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'rust-resource-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, dirname(path)), { recursive: true });
  return root;
}

it('converts the Rust Orders starter without changing the API client, IR, or migration plan', async () => {
  const root = await project();
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  const example = join(repo, 'examples/rust-orders');
  await cp(join(example, 'src'), join(root, 'src'), { recursive: true });
  await copyFile(join(example, 'srijika.bindings.json'), join(root, 'srijika.bindings.json'));
  const inspect = async () => {
    const { model, diagnostics } = await inspectBackend(root, 'rust');
    expect(diagnostics).toEqual([]);
    const { fields, operations } = model!.resources[0]!;
    return {
      fields,
      operations,
      bindings: model!.bindings,
      ir: createBackendIR(model!),
      client: await exportBackend(root, undefined, { target: 'rust', react: true }),
      migration: await planBackendMigration(root, { target: 'rust', dryRun: true }),
    };
  };
  const before = await inspect();
  await copyFile(join(repo, 'tests/fixtures/backend/rust-resource', path), join(root, path));
  const duplicate = await inspectBackend(root, 'rust');
  expect(duplicate.model).toBeNull();
  const conflict = duplicate.diagnostics[0]!;
  expect(conflict).toMatchObject({
    file: original,
    code: 'backend/declaration',
    line: 2,
  });
  expect(conflict.message).toContain('Duplicate resource owner');
  expect((await readFile(join(root, original), 'utf8')).slice(conflict.start, conflict.end)).toBe(
    "'orders'",
  );
  await rm(join(root, original));
  const after = await inspect();
  expect(after).toEqual(before);
  expect(after.migration.sql).toContain('internal_note');
  expect(JSON.stringify(publicContract(after.ir))).not.toContain('internal_note');
  expect(after.ir.requirements.actions).toContain('orders.cancel');
  const planned = await planBackendGeneration(root, rustGenerator, 'rust');
  expect(planned.manifest.locations['orders/operation/cancel']).toMatchObject({
    file: path,
    line: 17,
  });

  const { graph } = await loadBackendImpact(root, undefined, 'rust');
  expect(
    graph.nodes.filter((n) => n.id.startsWith('file/') && n.location.file === path),
  ).toHaveLength(1);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({ from: 'file/' + path, to: 'orders', reason: 'Declares resource' }),
  );
  await expect(
    planBackendEdit(
      root,
      { resource: 'orders', field: 'note', flag: 'filter', enabled: false },
      { target: 'rust', apiRoot: root },
    ),
  ).rejects.toThrow(/native resource/);
  expect(existsSync(join(root, original))).toBe(false);
});

it('checks references across mixed owners using the same public and database rules', () => {
  const customer = {
    path: 'src/features/customers/customers.resource.ts',
    source: 'export default ' + body.replace('orders', 'customers') + ';',
  };
  const field = '{"type":"uuid","references":"customers.id"}';
  const order = body.replace('"fields":{', '"fields":{\r\n  "customer_id": ' + field + ',\r\n');
  const established = compileBackend([
    customer,
    { path: original, source: 'export default ' + order + ';' },
  ]).model!;
  const rust = wrap(order);
  const { model, diagnostics } = compileBackend([{ path, source: rust }, customer]);
  expect(diagnostics).toEqual([]);
  expect(model!.dependencies).toEqual([
    { from: 'orders/field/customer_id', to: 'customers/field/id' },
  ]);
  const at = model!.locations['orders/field/customer_id']!;
  expect(at).toMatchObject({ file: path, line: 2, column: 18 });
  expect(rust.slice(at.start, at.end)).toBe(field);
  expect(createBackendIR(model!)).toEqual(createBackendIR(established));
  expect(planDatabase(databaseSchema(established), databaseSchema(model!))).toEqual({
    sql: [],
    warnings: [],
  });
  expect(compileBackend([{ path, source: rust }]).diagnostics).toMatchObject([
    { ...at, code: 'backend/relation' },
  ]);
});

it.each([
  [source.replace('"staff"', '"Bad policy"'), '"Bad policy"'],
  [source.replace('"staff"', 'policy()'), 'policy'],
  [source.replace('true', 'is_primary!()'), 'is_primary'],
  [source.replace('true', 'TRUE'), 'TRUE'],
  [source.replace('true', '\rtrue'), '\r'],
  [source.replace('true', 'true,'), '}'],
  [source.replace('true', 'true /* comment */'), '/* comment */'],
  [source.replace('true', 'true, "\\u0074ype":"uuid"'), '"\\u0074ype"'],
  [source.replace('"staff"', "'staff'"), "'staff'"],
  [source.replace('"staff"', '"st\\x61ff"'), '"st\\x61ff"'],
  [source.replace('"staff"', '["staff"]'), '['],
  [source.replace('true', '{'.repeat(10000)), '{'],
  [source.replace('"orders"', '"elsewhere"'), '"elsewhere"'],
  ['pub const RESOURCE: &str = include_str!("orders.json");', 'include_str'],
  ['pub const RESOURCE: &str = concat!("{}", "{}");', 'concat'],
  ['#[cfg(test)]\n' + source, '#'],
  [source + '\nrun!();', 'run'],
  [source.replace('"#;', ''), 'r#"'],
])('locates unsupported Rust syntax or invalid data (#%#)', (input, token) => {
  const result = compileBackend([{ path, source: input }]);
  expect(result.model).toBeNull();
  const diagnostic = result.diagnostics[0]!;
  expect(diagnostic).toMatchObject({ file: path, code: 'backend/declaration' });
  expect(input.slice(diagnostic.start, diagnostic.end)).toBe(token);
});

it('counts the wrapper and literal in both ownership checks without invoking Cargo or expanding macros', async () => {
  const root = await project();
  await writeFile(
    join(root, 'Cargo.toml'),
    '[package]\nname="orders"\nversion="0.1.0"\nedition="2021"\n',
  );
  await writeFile(join(root, 'src/lib.rs'), '');
  await writeFile(join(root, 'build.rs'), 'fn main() { std::fs::write("ran", "yes").unwrap(); }\n');
  const check = async (count: number) => {
    const fields = Array.from({ length: count }, (_, i) => '"f' + i + '":{"type":"integer"},');
    const content = wrap(
      body.replace('"fields":{', '"fields":{\r\n\r\n' + fields.join('\r\n') + '\r\n'),
    );
    await writeFile(join(root, path), content);
    const owned = await inspectBackendArchitecture(root, 'rust');
    const managed = await inspectBackend(root);
    return { owned, managed };
  };
  const valid = await check(26);
  expect(valid.managed.diagnostics).toEqual([]);
  expect(valid.owned.diagnostics).toEqual([]);
  expect(valid.owned.files).toContainEqual(
    expect.objectContaining({
      path,
      meaningfulLines: 28,
      owner: { kind: 'feature', root: 'src/features/orders' },
    }),
  );
  const excess = await check(27);
  for (const report of [excess.managed, excess.owned])
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ file: path, line: 30, code: 'backend/line-limit' }),
    );
  await writeFile(join(root, path), 'pub const RESOURCE: &str = make_resource!();');
  expect((await inspectBackend(root)).diagnostics[0]?.code).toBe('backend/declaration');
  expect(existsSync(join(root, 'ran'))).toBe(false);
  expect(existsSync(join(root, 'target'))).toBe(false);
});
