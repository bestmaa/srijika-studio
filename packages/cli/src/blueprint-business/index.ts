import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  applyFeatures,
  exportBackend,
  planFeatures,
  serviceWorkspaceAt,
  SrijikaProjectFileSystem,
  type ProductBlueprintPlan,
} from '@srijika/developer-engine';
import { actionSource, resourceSource, withBusinessActions } from './backend.js';
import { businessFlows } from './flows.js';
import { productIndex, screenFiles } from './screen.js';
import { nodeTestSource, scenarioSource } from './scenario.js';

function json(value: unknown) {
  return JSON.stringify(value, null, 2) + '\n';
}

function packageName(specifier: string) {
  return specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');
}

async function create(fs: SrijikaProjectFileSystem, file: string, source: string) {
  const target = fs.resolve(file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, source, { flag: 'wx' });
}

async function replace(fs: SrijikaProjectFileSystem, file: string, source: string) {
  const metadata = await fs.inspectRegularFile(file);
  if (metadata.nlink !== 1) throw new Error('Expected a stage-local file: ' + file);
  await writeFile(fs.resolve(file), source, { flag: 'w' });
}

export async function applyProductStarterFlow(stagedRoot: string, plan: ProductBlueprintPlan) {
  const fs = await SrijikaProjectFileSystem.open(stagedRoot);
  const stage = await serviceWorkspaceAt(fs.root);
  if (
    stage?.root !== fs.root ||
    stage.choice?.target !== 'typescript' ||
    stage.choice.mode !== 'managed' ||
    stage.choice.auth !== 'builtin' ||
    stage.choice.database !== 'sqlite' ||
    !stage.choice.strict ||
    !stage.workspace.apps.some((app) => app.id === 'admin') ||
    plan.blueprint.apps.some((id) => !stage.workspace.apps.some((app) => app.id === id))
  ) {
    throw new Error(
      'Use a fresh managed TypeScript and SQLite staging workspace with a strict admin dashboard.',
    );
  }
  const flows = businessFlows(plan);
  const api = 'apps/api/';
  const root = fs.resolve(api);
  const moduleOptions = { app: 'api', ui: 'admin' };
  const modules = await planFeatures(fs.root, plan.blueprint.modules, moduleOptions);
  if (!modules.planId)
    throw new Error('Unable to install starter modules. ' + modules.blockers.join(' '));
  await applyFeatures(fs.root, plan.blueprint.modules, modules.planId, moduleOptions);

  const bindings = api + 'srijika.server.ts';
  const { source } = await fs.readText(bindings, 64 * 1024);
  for (const flow of flows) {
    const feature = api + 'src/features/' + flow.resource + '/';
    const declaration = feature + flow.resource + '.resource.ts';
    if (plan.blueprint.id === 'restaurant' && flow.owner === plan.primaryOwner) {
      await replace(fs, declaration, resourceSource(flow));
    } else {
      await create(fs, declaration, resourceSource(flow));
    }
    const handler = `operations/${flow.action}/${flow.action}.action.ts`;
    await create(fs, feature + handler, actionSource(flow));
    await create(fs, feature + 'public.ts', `export { advance } from './${handler}';\n`);
    for (const [file, source] of Object.entries(screenFiles(flow))) await create(fs, file, source);
  }
  await replace(fs, bindings, withBusinessActions(source, flows));

  const primary = flows.find(({ owner }) => owner === plan.primaryOwner)!;
  const libraries = [...new Set(plan.blueprint.libraries.map(packageName))].sort();
  for (const [app, sharedRoot, neededLibrary] of [
    ['api', 'src/shared/product', '@srijika/cli'],
    ['admin', 'src/shared', 'react'],
  ] as const) {
    const allow = libraries.length ? [...new Set([...libraries, neededLibrary])] : [];
    await create(
      fs,
      `apps/${app}/srijika.rules.json`,
      json({
        version: 2,
        profile: plan.blueprint.profile,
        ownersRoot: 'src/features',
        sharedRoot,
        tests: false,
        libraries: { allow },
      }),
    );
  }
  await create(
    fs,
    'apps/admin/srijika.config.json',
    json({
      sourceOfTruth: 'tsx',
      entry: `src/features/${primary.owner}/${primary.component}.ui.tsx`,
    }),
  );
  await create(fs, 'apps/admin/app/product/page.tsx', productIndex(flows));
  await create(fs, api + 'test/product-scenario.ts', scenarioSource(flows));
  await create(fs, api + 'test/product-flow.test.ts', nodeTestSource);

  const manifest = api + 'package.json';
  const metadata = JSON.parse((await fs.readText(manifest, 64 * 1024)).source) as {
    scripts: Record<string, string>;
  };
  metadata.scripts['test:product'] =
    'node --experimental-strip-types --test test/product-flow.test.ts';
  await replace(fs, manifest, json(metadata));
  const tsconfig = api + 'tsconfig.json';
  const typecheck = JSON.parse((await fs.readText(tsconfig, 64 * 1024)).source) as {
    include: string[];
  };
  typecheck.include.push('test');
  await replace(fs, tsconfig, json(typecheck));

  const output = await exportBackend(root);
  const exported = join(root, output.directory);
  const snapshot = await SrijikaProjectFileSystem.open(exported);
  for (const file of output.files) {
    const { source } = await snapshot.readText(file, 8 * 1024 * 1024);
    const target = 'packages/api-client/' + file;
    if (await fs.isRegularFile(target)) await replace(fs, target, source);
    else await create(fs, target, source);
  }

  await create(
    fs,
    'PRODUCT.md',
    `# ${primary.title}\n\n` +
      'Review the schema with `pnpm --filter api exec srijika backend setup . --json`. ' +
      'Apply the reviewed plan explicitly with `pnpm --filter api exec srijika backend setup . --apply <plan-id>`. ' +
      'Start the API and admin using their dev scripts, then open the admin sign-in and follow the owner setup instructions.\n\n' +
      `Open \`/admin/product/${primary.owner}\` to add a ${primary.record} and ${primary.actionLabel.toLowerCase()}. ` +
      'Use the Team access screen and route grants to give operators only the permissions they need.\n\n' +
      'Run `pnpm --filter api test:product` for a clean SQLite test covering owner actions and access denial.\n\n' +
      'Edit the matching resource and operation under `apps/api/src/features` and the screen under `apps/admin/src/features`. ' +
      'Review schema changes before applying migrations or exporting an updated client. ' +
      'To remove the sample, remove its resource and matching action binding, screen and route, then update the tests and generated client. ' +
      'Before retiring a table, review the migration and retain any data you need.\n',
  );
}
