import { cp, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { pythonGenerator } from '../src/backend/python-generator.js';

export async function pythonOrdersSource() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'python-orders-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const example = fileURLToPath(new URL('../../../examples/python-orders/', import.meta.url));
  await Promise.all(
    ['src', 'srijika.bindings.json'].map((name) =>
      cp(join(example, name), join(root, name), { recursive: true }),
    ),
  );
  return root;
}

export async function generatePythonOrders() {
  const root = await pythonOrdersSource();
  const plan = await planBackendGeneration(root, pythonGenerator);
  await applyBackendGeneration(root, plan.planId, pythonGenerator);
  return { root, output: join(root, plan.directory) };
}
