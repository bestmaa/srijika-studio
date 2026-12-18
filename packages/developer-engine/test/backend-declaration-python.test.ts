import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { compileBackend, inspectBackend } from '../src/backend/compiler.js';
import { exportBackend } from '../src/backend/export.js';
import { createBackendIR, serializeBackendIR } from '../src/backend/ir.js';
import { planBackendMigration } from '../src/backend/migrations.js';
import { publicContract } from '../src/backend/public-contract.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const base = 'src/features/orders/orders.resource.';
const path = base + 'py';
const fixture = join(repo, 'tests/fixtures/backend/python-resource', path);
const fields = '{"id":{"type":"uuid","primary":true}}';
const body = '{"id":"orders","fields":' + fields + ',"operations":{"read":{"policy":"staff"}}}';
const wrap = (text: string) => "RESOURCE = r'''" + text + "'''\n";
const compile = (source: string) => compileBackend([{ path, source }]);

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'python-resource-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  async function put(file: string, source: string) {
    const dest = join(root, file);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, source);
  }
  return { root, put };
}

it('preserves the Orders contract, client, named policies and migration plan without loading Python', async () => {
  const { root, put } = await project();
  const access = 'src/shared/access/public.py';
  const cancel = 'src/features/orders/operations/cancel/handler.py';
  const marker = join(root, 'executed');
  const registered = {
    actions: { 'orders.cancel': { file: cancel, symbol: 'cancel' } },
    policies: { staff: { file: access, symbol: 'staff' } },
    providers: { authenticate: { file: access, symbol: 'identify' } },
  };
  await Promise.all([
    put('srijika.bindings.json', JSON.stringify({ version: 1, targets: { python: registered } })),
    put(
      'side_effect.py',
      'from pathlib import Path\nPath(' + JSON.stringify(marker) + ').touch()\n',
    ),
    put(
      access,
      'import side_effect\ndef identify(request): return None\ndef staff(call): return False\n',
    ),
    put(cancel, 'def cancel(call, row, data): return row\n'),
    put(base + 'ts', await readFile(join(repo, 'examples/rust-orders', base + 'ts'), 'utf8')),
  ]);
  async function snapshot() {
    const { model, diagnostics } = await inspectBackend(root, 'python');
    expect(diagnostics).toEqual([]);
    const ir = createBackendIR(model!);
    return {
      bindings: model!.bindings,
      ir: serializeBackendIR(ir),
      contract: publicContract(ir),
      artifacts: await exportBackend(root, undefined, {
        target: 'python',
        react: true,
      }),
      migration: await planBackendMigration(root, {
        target: 'python',
        dryRun: true,
      }),
    };
  }
  const before = await snapshot();
  await rm(join(root, base + 'ts'));
  await copyFile(fixture, join(root, path));
  const after = await snapshot();
  expect(after).toEqual(before);
  expect(after.bindings?.registration).toEqual(registered);
  const orders = after.contract.resources['orders']!;
  expect(orders.operations['cancel']).toMatchObject({
    method: 'POST',
    path: '/api/orders/:id/cancel',
    policy: 'staff',
  });
  expect(orders.fields['note']?.nullable).toBe(false);
  expect(orders.fields['paid']?.nullable).toBe(true);
  expect(orders.fields).not.toHaveProperty('internal_note');
  expect(after.migration.sql).toContain('internal_note');
  const client = pathToFileURL(join(root, after.artifacts.directory, 'client.mjs'));
  const { decodeInput } = (await import(client.href)) as {
    decodeInput: (resource: string, operation: string, args: unknown) => unknown;
  };
  const create = (input: unknown) => decodeInput('orders', 'create', { input });
  for (const amount of [-2147483648, 2147483647, null]) {
    const input = { note: 'Lunch', amount, paid: false };
    expect(create(input)).toEqual({ input });
  }
  for (const input of [
    {},
    { note: null },
    { note: 'Lunch', amount: 2147483648 },
    { note: 'Lunch', amount: -2147483649 },
    { note: 'Lunch', internal_note: 'hidden' },
  ])
    expect(() => create(input)).toThrow();
  expect(existsSync(join(root, '__pycache__'))).toBe(false);
  expect(existsSync(marker)).toBe(false);
  await put(path, 'import side_effect\n' + wrap(body));
  const rejected = await inspectBackend(root, 'python');
  expect(rejected.model).toBeNull();
  expect(rejected.diagnostics[0]).toMatchObject({
    file: path,
    start: 0,
    end: 6,
    line: 1,
    column: 1,
  });
  expect(existsSync(marker)).toBe(false);
});

it('preserves Python keywords as wire names and points to the source of a broken relation', () => {
  const related = '{"type":"uuid","references":"customers.id"}';
  const source = wrap(
    body.replace(fields, fields.slice(0, -1) + ',\r\n  "class": ' + related + '}'),
  );
  const customer = {
    path: 'src/features/customers/customers.resource.ts',
    source: 'export default ' + body.replace('orders', 'customers') + ';',
  };
  const { model, diagnostics } = compileBackend([customer, { path, source }]);
  expect(diagnostics).toEqual([]);
  expect(publicContract(model!).resources['orders']?.fields['class']?.references).toBe(
    'customers.id',
  );
  const at = model!.locations['orders/field/class']!;
  expect(at).toMatchObject({ file: path, line: 2, column: 12 });
  expect(source.slice(at.start, at.end)).toBe(related);
  expect(compile(source).diagnostics).toMatchObject([{ ...at, code: 'backend/relation' }]);
});

it.each([
  ['ts', 'export default ' + body + ';'],
  ['rs', 'pub const RESOURCE: &str = r#"' + body + '"#;'],
  ['go', 'package orders\nconst OrdersResource = \x60' + body + '\x60\n'],
])('rejects conflicting Python and %s declarations independent of target', (language, source) => {
  const result = compileBackend([
    { path, source: wrap(body) },
    { path: base + language, source },
  ]);
  expect(result.model).toBeNull();
  expect(result.diagnostics[0]?.message).toContain('Duplicate resource owner');
});

it.each([
  ['RESOURCE = make_resource()\n', 'make_resource'],
  ['RESOURCE = f"""{}"""', 'f'],
  ['RESOURCE =\n' + wrap(body), '\n'],
  ['  ' + wrap(body), ' '],
  [wrap(body) + 'print(1)', 'print'],
  [wrap(body).trimEnd() + ' + other', '+'],
  [wrap(body).slice(0, -4), "r'''"],
  [wrap(body.replace('true', 'True')), 'True'],
  [wrap(body.replace('true', 'False')), 'False'],
  [wrap(body.replace('"staff"', 'select_policy()')), 'select_policy'],
  [wrap(body.replace('"staff"', '"Unknown role"')), '"Unknown role"'],
  [wrap(body.replace('"primary"', '"__proto__"')), '"__proto__"'],
  [wrap(body.replace('"primary"', '"prototype"')), '"prototype"'],
  [wrap(body.replace('"primary"', '"constructor"')), '"constructor"'],
  [wrap(body.replace('"primary"', '"\\u0074ype"')), '"\\u0074ype"'],
])('rejects unsafe or unsupported declarations at the original token (#%#)', (source, token) => {
  const result = compile(source);
  expect(result.model).toBeNull();
  const issue = result.diagnostics[0]!;
  expect(issue).toMatchObject({ file: path, code: 'backend/declaration' });
  expect(source.slice(issue.start, issue.end)).toBe(token);
});

it('counts the multiline Python literal and its wrapper against the same budget', () => {
  const extra = (n: number) =>
    Array.from({ length: n }, (_, i) => '"field' + i + '":{"type":"text"},').join('\n');
  const declaration = (n: number) =>
    wrap(body.replace(fields, '{\n' + extra(n) + '\n' + fields.slice(1)));
  expect(compile(declaration(26)).diagnostics).toEqual([]);
  expect(compile(declaration(27)).diagnostics).toMatchObject([
    { code: 'backend/line-limit', line: 29, file: path },
  ]);
});
