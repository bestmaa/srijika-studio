import { createHash } from 'node:crypto';
import { exportBackend } from '../src/backend/export.js';
import { execFile } from 'node:child_process';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { planBackendGeneration, applyBackendGeneration } from '../src/backend/generation.js';
import { pythonGenerator } from '../src/backend/python-generator.js';
import { inspectPythonTypes } from '../src/backend/python-types.js';
import { generatePythonOrders, pythonOrdersSource } from './python-orders.js';

const python = process.env['SRIJIKA_TEST_PYTHON'];
const checker = fileURLToPath(new URL('../node_modules/pyright/index.js', import.meta.url));
const action = 'src/features/orders/operations/cancel/cancel.py';
const exec = promisify(execFile);

it('exposes a digest of the exported public OpenAPI file', async () => {
  const { root, output } = await generatePythonOrders();
  const { directory } = await exportBackend(root, undefined, { target: 'python' });
  const body = await readFile(join(root, directory, 'openapi.json'));
  const digest = createHash('sha256').update(body).digest('hex');
  expect(await readFile(join(output, 'srijika_service/__init__.py'), 'utf8')).toContain(
    'OPENAPI_SHA256 = "' + digest + '"',
  );
});

it('preserves custom edits and reports conflicts in managed files', async () => {
  const { root, output } = await generatePythonOrders();
  const plan = await planBackendGeneration(root, pythonGenerator);
  expect(plan.changes.every((c) => c.kind === 'unchanged')).toBe(true);
  expect(plan.manifest.files.find((f) => f.path.endsWith('contracts.py'))?.sources).toContain(
    'orders/operation/cancel',
  );
  const custom = join(root, action);
  const edit = (await readFile(custom, 'utf8')).replace('"Cancelled"', '"Voided"');
  await writeFile(custom, edit);
  const rerun = await applyBackendGeneration(root, plan.planId, pythonGenerator);
  expect(rerun).toEqual(plan);
  expect(await readFile(custom, 'utf8')).toBe(edit);
  const model = join(output, 'srijika_service', 'model.py');
  await writeFile(model, '# local edit\n');
  const conflict = await planBackendGeneration(root, pythonGenerator);
  expect(conflict.changes).toContainEqual({
    path: 'srijika_service/model.py',
    kind: 'conflict',
    reason: 'Local edits',
  });
  await expect(applyBackendGeneration(root, conflict.planId, pythonGenerator)).rejects.toThrow(
    /conflict/,
  );
  expect(await readFile(model, 'utf8')).toBe('# local edit\n');
  expect(await readFile(custom, 'utf8')).toBe(edit);
}, 30000);

it('checks generated calls and detects provider and action type changes', async () => {
  const { root } = await generatePythonOrders();
  const clean = await inspectPythonTypes(root, checker);
  expect(clean.diagnostics).toEqual([]);
  expect(clean.files.some((f) => f.endsWith('srijika_service/contracts.py'))).toBe(true);
  const custom = join(root, action);
  const edit = (await readFile(custom, 'utf8')).replace('def cancel', 'async def cancel');
  await writeFile(custom, edit);
  const report = await inspectPythonTypes(root, checker);
  expect(
    report.diagnostics.some(
      (d) =>
        d.file.endsWith('srijika_service/bindings.py') &&
        d.message.includes('reportAssignmentType'),
    ),
  ).toBe(true);
}, 120000);

it('fails before emission on absent or unimportable implementation files', async () => {
  const root = await pythonOrdersSource();
  const file = join(root, 'srijika.bindings.json');
  const old = await readFile(file, 'utf8');
  await writeFile(file, old.replace('"cancel"', '"other"'));
  await expect(planBackendGeneration(root, pythonGenerator)).rejects.toThrow(
    /Missing implementation symbol/,
  );
  const invalid = action.replace('cancel.py', 'class.py');
  await cp(join(root, action), join(root, invalid));
  await writeFile(file, old.replace(action, invalid));
  await expect(planBackendGeneration(root, pythonGenerator)).rejects.toThrow(/importable/);
});

const direct = String.raw`
import sys
sys.path[:0] = sys.argv[1:3]
from srijika_service import Request, create_service, ROUTES
service = create_service()
token = {"authorization": "Bearer demo"}
def call(method, path="", body=None):
    return service.dispatch(Request(method, "/api/orders" + path, token, body))
assert len(ROUTES) == 6
assert service.dispatch(Request("GET", "/api/orders")).status == 403
for bad in ({}, {"note": None}, {"note":"Lunch", "amount":True}, {"note":"Lunch", "internal_note":"secret"}):
    assert call("POST", body=bad).status == 400
reply = call("POST", body={"note":"Lunch", "paid":False})
assert reply.status == 201, reply
row = reply.body["data"]
assert row["amount"] is None and "internal_note" not in row
path = "/" + row["id"]
assert call("POST",path+"/cancel",{}).status == 400
assert call("GET",path).body["data"] == row
cancelled = call("POST",path+"/cancel",{"reason":"Wrong table"})
assert cancelled.status == 200 and cancelled.body["data"]["note"] == "Cancelled"
assert "internal_note" not in cancelled.body["data"]
assert call("DELETE",path).status == 204
assert call("GET",path).status == 404
print("ok")
`;

it.runIf(!!python)(
  'runs without site packages and refuses async hooks before dispatch',
  async () => {
    const { root, output } = await generatePythonOrders();
    const run = () =>
      exec(python!, ['-I', '-S', '-B', '-c', direct, output, join(root, 'src')], { cwd: root });
    expect((await run()).stdout.trim()).toBe('ok');
    const hook = join(root, action);
    await writeFile(hook, (await readFile(hook, 'utf8')).replace('def cancel', 'async def cancel'));
    await expect(run()).rejects.toThrow(/synchronous binding for actions.orders.cancel/);
  },
  30000,
);

it.runIf(!!python && process.env['SRIJIKA_TEST_PYTHON_WHEEL'] === '1')(
  'installs the generated wheel from a clean copy without resolving runtime packages',
  async () => {
    const { root, output } = await generatePythonOrders();
    const stage = join(root, 'package');
    const installed = join(root, 'installed');
    await cp(output, stage, { recursive: true });
    await exec(
      python!,
      [
        '-I',
        '-B',
        '-m',
        'pip',
        '--isolated',
        '--disable-pip-version-check',
        'install',
        '--no-index',
        '--no-deps',
        '--no-build-isolation',
        '--no-compile',
        '--target',
        installed,
        stage,
      ],
      { cwd: root },
    );
    const result = await exec(
      python!,
      ['-I', '-S', '-B', '-c', direct, installed, join(root, 'src')],
      { cwd: root },
    );
    expect(result.stdout.trim()).toBe('ok');
    expect(await readFile(join(installed, 'srijika_service/py.typed'), 'utf8')).toBe('');
  },
  120000,
);
