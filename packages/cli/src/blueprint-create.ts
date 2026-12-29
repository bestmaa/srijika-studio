import { createHash } from 'node:crypto';
import { lstat, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import {
  checkProductRules,
  checkServiceWorkspace,
  createConfiguredWorkspace,
  inspectBrowserProject,
  parseProductBlueprintJson,
  planProductBlueprint,
  SrijikaProjectFileSystem,
  workspaceChoice,
  type ProductBlueprintPlan,
} from '@srijika/developer-engine';
import { projectMcpArguments } from '@srijika/project-scaffold';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { applyProductStarterFlow } from './blueprint-business/index.js';
import { writeBrowserBlueprint } from './blueprint-browser/index.js';

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

async function request(source: string) {
  if (!source.endsWith('.json')) return { input: { version: 1, id: source }, revision: null };
  const path = resolve(source);
  const fs = await SrijikaProjectFileSystem.open(dirname(path));
  if ((await fs.inspectRegularFile(basename(path))).nlink !== 1)
    throw new Error('Expected a single local blueprint file.');
  const { source: text } = await fs.readText(basename(path), 64 * 1024);
  return { input: parseProductBlueprintJson(text), revision: digest(text) };
}

async function vacant(path: string) {
  try {
    await lstat(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error(
    'Destination already exists. Choose a new directory to keep your files unchanged.',
  );
}

export async function previewBlueprint(directory: string, source: string, version: string) {
  const absolute = resolve(directory);
  const parent = await SrijikaProjectFileSystem.open(dirname(absolute));
  const name = basename(absolute);
  if (
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(name) ||
    name.length > 64 ||
    /^(?:aux|con|prn|nul|com[0-9]|lpt[0-9])$/iu.test(name)
  )
    throw new Error('Choose a portable lowercase project name with optional hyphens.');
  const root = parent.resolve(name);
  await vacant(root);
  const { input, revision } = await request(source);
  const plan = planProductBlueprint(input);
  const planId = digest(JSON.stringify([root, version, plan.id, revision]));
  return {
    version: 1 as const,
    root,
    planId,
    plan,
    generator: version,
    pending: plan.blueprint.reference
      ? ['Review referenced packages separately before installation.']
      : [],
  };
}

async function service(root: string, plan: ProductBlueprintPlan) {
  const choice = workspaceChoice({
    apps: plan.blueprint.apps,
    database: 'sqlite',
    auth: 'builtin',
    strict: true,
  });
  const connection = (cwd: string) => ({
    command: 'npx',
    args: projectMcpArguments(cwd, 'discover', 'backend,code'),
  });
  await createConfiguredWorkspace(root, choice, {
    '.mcp.json': json({ mcpServers: { 'srijika-project': connection('.') } }),
    '.vscode/mcp.json': json({
      servers: { 'srijika-project': { type: 'stdio', ...connection('${workspaceFolder}') } },
    }),
    'README.md': [
      '# ' + plan.blueprint.id + ' workspace',
      '',
      'Start with [the product walkthrough](PRODUCT.md). This workspace uses local SQLite.',
      'No dependencies have been installed and no database has been opened.',
      '',
      '1. Review `srijika.blueprint.json` and its lock file. Install dependencies with `pnpm install`.',
      '2. Run `pnpm --filter api test:product` against a temporary database.',
      '3. Check all owners and types with `srijika workspace check . --strict`.',
      '4. Follow the setup, migration and owner steps in the walkthrough to launch your copy.',
      '',
      'The editable API lives in `apps/api`. The admin screen is in `apps/admin`.',
      'Regenerate the shared client after editing the schema. Keep credentials out of source control.',
      '',
    ].join('\n'),
  });
  await applyProductStarterFlow(root, plan);
}

async function verify(root: string, plan: ProductBlueprintPlan) {
  const service = !!plan.contracts.workspace;
  const report = service ? await checkServiceWorkspace(root) : await inspectBrowserProject(root);
  if (report.diagnostics.length)
    throw new Error('Starter checks failed: ' + report.diagnostics[0]!.message);
  const scopes = service ? ['apps/api', ...plan.blueprint.apps.map((id) => 'apps/' + id)] : ['.'];
  let checked = 0;
  for (const scope of scopes) {
    const rules = await checkProductRules(join(root, scope));
    if (!rules.ok || rules.truncated)
      throw new Error(
        'Starter policy failed in ' +
          scope +
          ': ' +
          rules.diagnostics[0]?.file +
          ' ' +
          rules.diagnostics[0]?.message,
      );
    checked += rules.checkedFiles;
  }
  if (!checked) throw new Error('Starter policy did not verify any owner sources.');
  return { checked };
}

export async function createBlueprint(
  directory: string,
  source: string,
  version: string,
  approved: string,
  signal?: AbortSignal,
) {
  const preview = await previewBlueprint(directory, source, version);
  if (preview.planId !== approved)
    throw new Error('Blueprint approval is stale. Preview this destination again.');
  const { root, plan } = preview;
  signal?.throwIfAborted();
  const tmp = await mkdtemp(join(dirname(root), '.srijika-blueprint-'));
  const staged = join(tmp, basename(root));
  try {
    if (plan.contracts.workspace) await service(staged, plan);
    else await writeBrowserBlueprint(staged, basename(root), plan);
    signal?.throwIfAborted();
    await writeFile(join(staged, 'srijika.blueprint.json'), json(plan.blueprint), { flag: 'wx' });
    const verification = await verify(staged, plan);
    const lock = {
      version: 1,
      generator: version,
      approval: preview.planId,
      definition: plan.id,
      modules: plan.modules,
      ownerOrder: plan.ownerOrder,
      contracts: plan.contracts,
      verification,
    };
    await writeFile(join(staged, 'srijika.blueprint.lock.json'), json(lock), { flag: 'wx' });
    const current = await previewBlueprint(directory, source, version);
    if (current.planId !== approved)
      throw new Error('Blueprint changed during generation. Preview again.');
    signal?.throwIfAborted();
    await rename(staged, root);
    return { ...preview, verification };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export async function runBlueprintCreation(
  parsed: ParsedArguments,
  directory: string,
  version: string,
) {
  assertKnownOptions(parsed, ['blueprint', 'dry-run', 'apply', 'json']);
  const output = booleanOption(parsed, 'json');
  const source = stringOption(parsed, 'blueprint');
  const approval = stringOption(parsed, 'apply');
  if (!source || (booleanOption(parsed, 'dry-run') && approval))
    throw new Error('Preview a blueprint before using --apply separately.');
  const result = approval
    ? await createBlueprint(directory, source, version, approval)
    : await previewBlueprint(directory, source, version);
  if (output) console.log(json({ status: approval ? 'created' : 'preview', ...result }).trimEnd());
  else {
    console.log(
      (approval ? 'Created ' : 'Preview ') + result.plan.blueprint.id + ' at ' + result.root,
    );
    console.log('Owners: ' + result.plan.ownerOrder.join(', '));
    console.log(
      'Modules: ' + (result.plan.modules.map((m) => m.name + '@' + m.version).join(', ') || 'none'),
    );
    console.log('Verify after setup: ' + result.plan.verification.join(' · '));
    for (const item of result.pending) console.log(item);
    if (!approval)
      console.log(
        'Review --json for the full plan. To create, repeat with --apply ' + result.planId,
      );
  }
  return 0;
}
