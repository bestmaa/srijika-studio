import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { pythonGenerator } from '../src/backend/python-generator.js';
import { pythonOrdersSource } from './python-orders.js';

const python = process.env['SRIJIKA_TEST_PYTHON'];
const exec = promisify(execFile);

async function constrained(field: string) {
  const root = await pythonOrdersSource();
  const path = join(root, 'src/features/orders/orders.resource.py');
  const text = await readFile(path, 'utf8');
  await writeFile(
    path,
    text.replace('"internal_note":', '"related": ' + field + ',\n    "internal_note":'),
  );
  const plan = await planBackendGeneration(root, pythonGenerator);
  await applyBackendGeneration(root, plan.planId, pythonGenerator);
  return { root, output: join(root, plan.directory) };
}

const guard = String.raw`
import sys
sys.path[:0] = sys.argv[1:3]
from srijika_service import Memory, ROUTES, create_service

class Missing(Memory):
    constraints = 1

class Supported(Memory):
    constraints = True

for database in (None, Memory(), Missing()):
    try:
        create_service(database)
    except ValueError as error:
        assert "foreign key constraints" in str(error)
    else:
        raise AssertionError("accepted unsupported repository")
service = create_service(Supported())
field = service.routes[0].fields["related"]
assert field == ROUTES[0].fields["related"]
if sys.argv[3] == "unique":
    assert field.unique and field.references is None
else:
    assert not field.unique and field.references == "orders.id"
`;

it.runIf(!!python).each([
  ['unique', '{"type":"text","unique":true}'],
  ['reference', '{"type":"uuid","references":"orders.id"}'],
])('requires a capable provider at startup for a %s constraint', async (kind, field) => {
  const { root, output } = await constrained(field);
  await exec(python!, ['-I', '-S', '-B', '-c', guard, output, join(root, 'src'), kind], {
    cwd: root,
  });
});
