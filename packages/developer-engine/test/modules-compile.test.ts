import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import { planModules, applyModules, moduleNames } from '../src/backend/modules/index.js';
import {
  inspectBackendSetup,
  applyBackendSetup,
  verifyBackendSetup,
} from '../src/backend/setup.js';
import { exportBackend } from '../src/backend/export.js';

it('installs every source and optional page, validates migration parity and checks strict contracts', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'sj-install-')));
  const workspace = join(parent, 'workspace');
  try {
    await createServiceWorkspace(workspace, 'sqlite', ['dashboard']);
    const options = { app: 'api', ui: 'dashboard' };
    const files = new Set<string>();
    for (const name of moduleNames) {
      const plan = await planModules(workspace, name, options);
      expect(plan.files.filter((f) => f.status === 'conflict')).toEqual([]);
      await applyModules(workspace, name, plan.planId, options);
      for (const file of plan.files)
        if (/\.tsx?$/.test(file.path)) files.add(join(workspace, file.path));
    }
    const pages = [...files].filter((f) => f.endsWith('.tsx'));
    expect(pages).toContain(join(workspace, 'apps/dashboard/app/modules/notifications/page.tsx'));
    for (const page of pages)
      expect((await readFile(page, 'utf8')).trimEnd().split('\n').length, page).toBeLessThanOrEqual(
        28,
      );
    const api = join(workspace, 'apps/api');
    const setup = await inspectBackendSetup(api);
    await applyBackendSetup(api, setup.planId);
    await verifyBackendSetup(api);
    const retry = await planModules(workspace, 'inventory', options);
    expect(retry.migration.sql).toEqual([]);
    const { serverDirectory } = await exportBackend(api);
    const contract = join(api, 'contracts.ts');
    await writeFile(
      contract,
      `import type { DatabaseRows } from './${serverDirectory}/rows.ts';
import type { Entry } from './src/shared/modules/reporting/data.ts';
import type { Move } from './src/shared/modules/inventory/balance.ts';
import type { RuntimeBindings } from '@srijika/cli/backend';
import { modules } from './src/shared/modules/index.ts';
export const sales=(entry:DatabaseRows['sales']):Entry=>entry;
export const inventory=(move:DatabaseRows['stock_moves']):Move=>move;
export const handlers: RuntimeBindings['modules']=modules;
`,
    );
    const repo = fileURLToPath(new URL('../../../', import.meta.url));
    const bindings = join(repo, 'packages/developer-engine/src/backend/runtime-bindings.ts');
    const program = ts.createProgram([...files, contract], {
      noEmit: true,
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.Preserve,
      types: ['node', 'react'],
      typeRoots: [join(repo, 'node_modules/@types')],
      paths: {
        react: [join(repo, 'node_modules/@types/react/index.d.ts')],
        '@srijika/cli/backend': [bindings],
      },
      strict: true,
      skipLibCheck: true,
      verbatimModuleSyntax: true,
      allowImportingTsExtensions: true,
      exactOptionalPropertyTypes: true,
      noUncheckedIndexedAccess: true,
      erasableSyntaxOnly: true,
    });
    const errors = ts.getPreEmitDiagnostics(program);
    expect(
      errors.map(
        (d) =>
          d.file?.fileName +
          ':' +
          d.start +
          ' ' +
          ts.flattenDiagnosticMessageText(d.messageText, ' '),
      ),
    ).toEqual([]);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}, 60000);
