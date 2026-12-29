import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  applyBackendSetup,
  checkProductRules,
  checkSrijikaArchitecture,
  checkSrijikaUiDiagnostics,
  createBackendHttpApp,
  createConfiguredWorkspace,
  inspectBackend,
  inspectBackendArchitecture,
  inspectBackendSetup,
  planProductBlueprint,
  workspaceChoice,
} from '@srijika/developer-engine';
import { expect, it, onTestFinished } from 'vitest';
import { loadRuntimeBindings } from '../../developer-engine/src/backend/adapter.js';
import { applyProductStarterFlow } from '../src/blueprint-business/index.js';

it.each([
  ['restaurant', 'orders', 'serve'],
  ['commerce', 'checkout', 'confirm'],
  ['crm', 'leads', 'qualify'],
  ['saas', 'subscriptions', 'activate'],
] as const)(
  'generates and exercises the %s product and its added owner',
  async (id, owner, action) => {
    const parent = await mkdtemp(join(tmpdir(), 'business-blueprint-'));
    onTestFinished(() => rm(parent, { recursive: true, force: true }));
    const root = join(parent, 'stage');
    const api = join(root, 'apps/api');
    const admin = join(root, 'apps/admin');
    const extra = 'after-sales';
    const plan = planProductBlueprint({
      version: 1,
      id,
      apps: ['admin', 'storefront'],
      owners: [owner, extra],
    });
    await createConfiguredWorkspace(
      root,
      workspaceChoice({
        target: 'typescript',
        mode: 'managed',
        adapter: 'starter',
        database: 'sqlite',
        strict: true,
        auth: 'builtin',
        apps: plan.blueprint.apps,
      }),
      {},
    );
    await applyProductStarterFlow(root, plan);

    const contract = JSON.parse(
      await readFile(join(root, 'packages/api-client/openapi.json'), 'utf8'),
    ) as { paths: Record<string, unknown> };
    expect(contract.paths).toHaveProperty(`/api/${owner}/{id}/${action}`);
    expect(contract.paths).toHaveProperty('/api/after_sales/{id}/archive');
    expect(await readFile(join(admin, 'app/product', owner, 'page.tsx'), 'utf8')).toContain(
      `${owner}.list()`,
    );
    expect(await readFile(join(admin, 'app/product', extra, 'page.tsx'), 'utf8')).toContain(
      'after_sales.list()',
    );
    const [apiPolicy, adminPolicy, architecture, visual] = await Promise.all([
      checkProductRules(api),
      checkProductRules(admin),
      checkSrijikaArchitecture(admin),
      checkSrijikaUiDiagnostics(admin),
    ]);
    expect(apiPolicy.diagnostics).toEqual([]);
    expect(adminPolicy.diagnostics).toEqual([]);
    expect(architecture.diagnostics).toEqual([]);
    expect(visual.diagnostics).toEqual([]);

    const compiled = await inspectBackend(api);
    expect(compiled.diagnostics).toEqual([]);
    expect((await inspectBackendArchitecture(api, 'typescript')).diagnostics).toEqual([]);
    await applyBackendSetup(api, (await inspectBackendSetup(api)).planId);
    const server = await createBackendHttpApp(api, compiled.model!, await loadRuntimeBindings(api));
    try {
      const { exerciseProductFlow } = (await import(
        pathToFileURL(join(api, 'test/product-scenario.ts')).href
      )) as {
        exerciseProductFlow: (
          project: string,
          dispatch: (request: Request) => Promise<Response>,
        ) => Promise<void>;
      };
      await exerciseProductFlow(api, (request) => Promise.resolve(server.app.request(request)));
    } finally {
      await server.close();
    }
  },
  30_000,
);
