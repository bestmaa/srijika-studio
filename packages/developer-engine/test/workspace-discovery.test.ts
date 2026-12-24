import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { discoverWorkspaceApps, resolveContextRoot } from '../src/workspace-discovery.js';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'workspace-discovery-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  async function mark(dir: string, marker = 'srijika.config.json', data: unknown = {}) {
    await mkdir(join(root, dir), { recursive: true });
    await writeFile(join(root, dir, marker), JSON.stringify(data));
  }
  return { root, mark };
}

it('requires an explicit project even for one match and rejects ambiguous names', async () => {
  const { root, mark } = await fixture();
  for (const path of ['.git', 'node_modules', 'dist', '.next', 'build'])
    await mark(path + '/invalid');
  await mark('first/admin');
  await mark('first/admin/test/fixture');
  await expect(resolveContextRoot(root)).rejects.toThrow(/--app.*first\/admin/);
  await mark('other/admin', 'srijika.browser.json');
  expect((await discoverWorkspaceApps(root)).apps).toEqual([
    { id: 'admin', root: 'first/admin', kind: 'react' },
    { id: 'admin', root: 'other/admin', kind: 'browser' },
  ]);
  await expect(resolveContextRoot(root, 'admin')).rejects.toThrow(/Ambiguous/);
  await expect(resolveContextRoot(root, '../admin')).rejects.toThrow(/Invalid app/);
  expect(await resolveContextRoot(root, './first/admin')).toBe(join(root, 'first/admin'));
  await mark('first/admin', 'srijika.browser.json');
  await expect(discoverWorkspaceApps(root)).rejects.toThrow(/Ambiguous project/);
});

it('keeps declared project IDs authoritative and rejects invalid manifest paths', async () => {
  const { root, mark } = await fixture();
  await mark('apps/admin');
  await mark('apps/admin', 'package.json');
  await mark('extra');
  const declare = (path: string) =>
    mark('', 'srijika.workspace.json', {
      version: 1,
      packageManager: 'pnpm',
      projects: [{ id: 'billing', root: path, framework: 'vite', testPort: 4174 }],
      sharedPackages: [],
    });
  await declare('apps/admin');
  expect(await discoverWorkspaceApps(root)).toEqual({
    source: 'workspace',
    apps: [{ id: 'billing', root: 'apps/admin', kind: 'vite' }],
  });
  expect(await resolveContextRoot(root, 'billing')).toBe(join(root, 'apps/admin'));
  await expect(resolveContextRoot(root, 'extra')).rejects.toThrow(/Invalid app/);
  await declare('../outside');
  await expect(discoverWorkspaceApps(root)).rejects.toThrow(/relative path/);
});

it('keeps a declared service graph intact and never follows undeclared projects', async () => {
  const { root, mark } = await fixture();
  await mark('apps/api', 'package.json');
  await mark('apps/admin', 'package.json');
  await mark('other');
  await mark('', 'srijika.backend.json');
  await mark('', 'srijika.workspace.json', {
    version: 2,
    packageManager: 'pnpm',
    apps: [
      { id: 'api', root: 'apps/api', kind: 'api', host: 'localhost', mount: '/api' },
      {
        id: 'admin',
        root: 'apps/admin',
        kind: 'admin',
        host: 'localhost',
        mount: '/',
        service: 'api',
      },
    ],
  });
  expect(await discoverWorkspaceApps(root)).toEqual({
    source: 'service',
    apps: [
      { id: 'api', root: 'apps/api', kind: 'api' },
      { id: 'admin', root: 'apps/admin', kind: 'admin' },
    ],
  });
  expect(await resolveContextRoot(root)).toBe(root);
  await expect(resolveContextRoot(root, 'admin')).rejects.toThrow(/workspace-relative/);
  await mark('apps/api', 'srijika.database.json');
  await expect(resolveContextRoot(join(root, 'apps/api'))).rejects.toThrow(
    /service workspace root/,
  );
});

it('refuses incomplete results when the scan hits its depth or app budget', async () => {
  const { root, mark } = await fixture();
  await mark('apps/api', 'srijika.database.json');
  await mark('deep/'.repeat(13));
  await expect(discoverWorkspaceApps(root)).rejects.toThrow(/12 levels/);
  await rm(join(root, 'deep'), { recursive: true });
  for (let i = 0; i < 128; i++) await mark('app-' + i);
  await expect(discoverWorkspaceApps(root)).rejects.toThrow(/128 applications/);
});

it('rejects a linked directory without exposing apps from its target', async () => {
  const { root, mark } = await fixture();
  await mark('apps/admin');
  await symlink(join(root, 'apps'), join(root, 'linked'), 'junction');
  await expect(discoverWorkspaceApps(root)).rejects.toThrow(/symbolic link/);
});

it('keeps an unrelated API independent without allowing a nested service member to change roots', async () => {
  const { root, mark } = await fixture();
  const service = {
    version: 2,
    packageManager: 'pnpm',
    apps: [{ id: 'api', root: 'apps/api', kind: 'api', host: 'localhost', mount: '/api' }],
  };
  await mark('services/shop', 'srijika.workspace.json', service);
  await mark('services/shop/apps/api', 'package.json');
  await mark('services/shop/apps/api', 'srijika.database.json');
  await mark('services/shop/apps/api-copy', 'srijika.database.json');
  await mark('services/shop/apps/api/nested', 'srijika.database.json');
  await mark('apps/web');
  await mark('apps/web', 'package.json');
  const project = { id: 'web', root: 'apps/web', framework: 'vite', testPort: 4174 };
  const declare = (projects: unknown[]) =>
    mark('', 'srijika.workspace.json', { version: 1, packageManager: 'pnpm', projects });
  await declare([project]);
  const serviceRoot = join(root, 'services/shop');
  const sibling = join(serviceRoot, 'apps/api-copy');
  expect(await resolveContextRoot(serviceRoot)).toBe(serviceRoot);
  expect(await resolveContextRoot(sibling)).toBe(sibling);
  for (const path of ['apps/api', 'apps/api/nested'])
    await expect(resolveContextRoot(join(serviceRoot, path))).rejects.toThrow(
      /service workspace root/,
    );
  await mark('services/shop/apps/api/nested', 'srijika.workspace.json', service);
  await mark('services/shop/apps/api/nested/apps/api', 'package.json');
  await expect(resolveContextRoot(join(serviceRoot, 'apps/api/nested'))).rejects.toThrow(
    /service workspace root/,
  );
  await declare([project, { ...project, root: 'apps/other', testPort: 4175 }]);
  await expect(resolveContextRoot(sibling)).rejects.toThrow(/Duplicate.*project id/);
});
