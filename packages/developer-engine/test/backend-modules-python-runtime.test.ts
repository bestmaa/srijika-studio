import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import {
  applyModuleDeparture,
  planModuleDeparture,
} from '../src/backend/modules/lifecycle/departure.js';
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
  'checks live SQLite dispatch and providers before and after native lifecycle changes',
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

    const eject = await planModuleDeparture(root, 'settings', 'eject');
    await applyModuleDeparture(root, 'settings', 'eject', eject.planId);
    const remove = await planModuleDeparture(root, 'file-upload', 'remove');
    await applyModuleDeparture(root, 'file-upload', 'remove', remove.planId);
    await promisify(execFile)(python!, ['-I', '-B', '-S', '-c', lifecycleCheck, root, output], {
      cwd: root,
    });
  },
  120000,
);

const lifecycleCheck = String.raw`
from pathlib import Path
import os
import sys
os.environ['PATH'] = ''
root = Path(sys.argv[1])
sys.path[:0] = [sys.argv[2], str(root / "src")]
from main import attach
from shared import modules
from shared.modules import providers, settings
from srijika_service import ROUTES, create_service
from srijika_service.sqlite import open_local
assert callable(settings.read)
assert providers.cache().read("missing") is None
assert not hasattr(modules, "file_upload")
assert not hasattr(providers, "files")
assert "files.read" not in modules.PERMISSIONS
with open_local(root, ROUTES) as db:
    host = attach(create_service(db), root, "https://example.org")
    assert any(route.path.endswith("/roles/list") for route in host.routes)
`;
