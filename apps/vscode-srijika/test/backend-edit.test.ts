import { cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyBackendEdit, planBackendEdit } from '@srijika/developer-engine';
import { expect, it, onTestFinished } from 'vitest';
import { editBackendOperation } from '../src/backend-edit';

it.each(['rust', 'go'] as const)(
  'validates an operation edit with the selected %s binding and API',
  async (target) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'editor-operation-')));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const fixture = new URL('../../../examples/native-gateways/', import.meta.url);
    await Promise.all(
      ['go.mod', 'Cargo.toml', 'src'].map((path) =>
        cp(new URL(path, fixture), join(root, path), { recursive: true }),
      ),
    );
    const registry = JSON.parse(
      await readFile(new URL('srijika.bindings.json', fixture), 'utf8'),
    ) as { targets: Record<string, unknown> };
    await writeFile(
      join(root, 'srijika.bindings.json'),
      JSON.stringify({ version: 1, targets: { [target]: registry.targets[target] } }),
    );
    const change = { resource: 'orders', operation: 'read', enabled: true, policy: 'operator' };
    const scope = { target, apiRoot: root };
    const plan = await planBackendEdit(root, change, scope);
    await expect(
      applyBackendEdit(root, change, plan.planId, { ...scope, apiRoot: join(root, 'other') }),
    ).rejects.toThrow('selected backend changed');
    await applyBackendEdit(root, change, plan.planId, scope);
    expect(await readFile(join(root, plan.file), 'utf8')).toContain(plan.after);
    await expect(applyBackendEdit(root, change, plan.planId, scope)).rejects.toThrow(
      'Stale change plan',
    );
  },
);

it('leaves routes under application control in architecture-only mode', async () => {
  await expect(
    editBackendOperation({
      root: '',
      workspaceRoot: '',
      directory: '',
      marker: '',
      mode: 'architecture-only',
      target: 'go',
      isCurrent: () => true,
    }),
  ).rejects.toThrow('own their routes');
});
