import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { backendTarget } from './binding-plan.js';
import { clientArtifacts } from './client-artifact.js';
import { encode, hash } from './generation-model.js';
import { renderFiles, reviewGeneration } from './generation-plan.js';
import { writeGeneration } from './generation-write.js';
import { inspectBackendIR, serializeBackendIR } from './ir.js';
import { migrationPreview } from './migrations.js';
import { databaseSchema } from './postgres-plan.js';
import { openApi, publicContract } from './public-contract.js';
import { workflowAdmin, workflowTest } from './workflow-artifacts.js';

interface Options {
  headless?: boolean;
  target?: string;
}
async function prepare(root: string, options: Options) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const target = backendTarget(options.target);
  const { ir, locations, diagnostics } = await inspectBackendIR(fs.root, target);
  if (!ir)
    throw new Error(diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'));
  if (!ir.resources.length)
    throw new Error('Declare at least one resource before generating a workflow.');
  const contract = publicContract(ir);
  const { summary: migration, sqlite } = await migrationPreview(fs, databaseSchema(ir));
  const headless = options.headless ?? false;
  const revision = hash(encode([serializeBackendIR(ir), migration, sqlite, headless]));
  const sources = ir.resources.map((r) => r.id);
  const output = {
    'client.ts': clientArtifacts(contract)['client.ts'],
    'contract.json': encode(contract),
    'openapi.json': encode(openApi(contract)),
    'contract.test.ts': workflowTest(contract),
    ...(!headless && { 'admin.ts': workflowAdmin(contract) }),
  };
  const { manifest, files } = renderFiles(
    'workflow',
    target,
    revision,
    locations,
    Object.entries(output).map(([path, content]) => ({ path, content, sources })),
  );
  const plan = await reviewGeneration(fs, manifest, files);
  const operations = Object.fromEntries(
    Object.entries(contract.resources).map(([id, r]) => [id, Object.keys(r.operations)]),
  );
  const report = {
    ...plan,
    migration,
    operations,
    headless,
    current: plan.changes.every((c) => c.kind === 'unchanged'),
  };
  return { report, files };
}

export async function resourceWorkflow(root: string, options: Options = {}, apply?: string) {
  const { report, files } = await prepare(root, options);
  if (apply === undefined) return report;
  function validate(next: typeof report) {
    if (next.changes.some((c) => c.kind === 'conflict'))
      throw new Error('Generation conflict. Preserve edited files and review the workflow.');
    if (next.planId !== apply)
      throw new Error('Stale workflow plan. Review again before applying.');
  }
  validate(report);
  if (!report.current)
    await writeGeneration(root, 'workflow', files, async () =>
      validate((await prepare(root, options)).report),
    );
  return (await prepare(root, options)).report;
}
