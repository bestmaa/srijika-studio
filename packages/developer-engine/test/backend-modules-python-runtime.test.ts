import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import { pythonGenerator } from '../src/backend/python-generator.js';
import { inspectPythonTypes } from '../src/backend/python-types.js';
import { project } from './python-modules.js';

const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const selected = process.env['SRIJIKA_TEST_PYTHON'];
const python = selected === '1' ? 'python3' : selected;

async function install() {
  const root = await project(true);
  for (const name of ['settings', 'reporting', 'inventory', 'notifications', 'file-upload']) {
    const preview = await planModules(root, name);
    await applyModules(root, name, preview.planId);
  }
  const plan = await planBackendGeneration(root, pythonGenerator);
  await applyBackendGeneration(root, plan.planId, pythonGenerator);
  return { root, output: join(root, plan.directory) };
}

it('checks ownership and all installed Python provider types', async () => {
  const { root } = await install();
  const [architecture, types] = await Promise.all([
    inspectBackendArchitecture(root, 'python'),
    inspectPythonTypes(root, local('../node_modules/pyright/index.js')),
  ]);
  expect(architecture.diagnostics).toEqual([]);
  expect(architecture.files.every((file) => file.meaningfulLines <= 28)).toBe(true);
  expect(types.diagnostics).toEqual([]);
}, 120000);

it.runIf(!!python)(
  'checks operations, live SQLite grants and alternate providers',
  async () => {
    const { root, output } = await install();
    await planBackendMigration(root, { target: 'python' });
    await runBackendMigrations(root, 'apply');
    const { stdout } = await promisify(execFile)(
      python!,
      ['-I', '-B', '-S', local('./python-modules-contract.py'), root, output],
      { cwd: root },
    );
    expect(stdout.trim()).toBe(
      'Verified Python modules, live permissions and alternate providers.',
    );
  },
  120000,
);
