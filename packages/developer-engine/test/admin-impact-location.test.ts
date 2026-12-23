import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { createConfiguredWorkspace } from '../src/backend/workspace.js';
import { workspaceChoice } from '../src/backend/workspace-choice.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';

it.each(['tsx', 'jsx'])(
  'maps admin screens and operations to the actual %s page',
  async (extension) => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), 'admin-location-')));
    onTestFinished(() => rm(parent, { recursive: true, force: true }));
    const root = join(parent, 'shop');
    const choice = workspaceChoice({
      database: 'sqlite',
      apps: ['admin'],
      strict: extension === 'tsx',
    });
    await createConfiguredWorkspace(root, choice, {});
    const { graph } = await loadBackendImpact(root);
    const file = 'apps/admin/app/[[...segments]]/page.' + extension;
    const source = graph.nodes.find((node) => node.id === 'file/' + file);
    expect(source?.location.file).toBe(file);
    expect(graph.nodes.find((node) => node.id === 'screen/admin/orders')?.location).toEqual(
      source?.location,
    );
    expect(
      graph.edges.find(
        (edge) => edge.from === 'screen/admin/orders' && edge.to === 'orders/client/list',
      )?.location,
    ).toEqual(source?.location);
  },
  30000,
);
