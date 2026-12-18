import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { bindingReport, backendTarget, type BackendTarget } from './binding-plan.js';
import { inspectBackendProject } from './compiler.js';
import { createBackendIR, parseBackendIR, serializeBackendIR } from './ir.js';
import {
  encode,
  hash,
  typescriptGenerator,
  validateGenerator,
  type BackendGenerator,
  type GenerationPlan,
} from './generation-model.js';
import { renderFiles, reviewGeneration } from './generation-plan.js';
import { gatewayFile } from './gateway-contract.js';
import { inspectGoModule } from './go-module.js';
import { openApi, publicContract } from './public-contract.js';
import { writeGeneration } from './generation-write.js';

export {
  typescriptGenerator,
  type GenerationManifest,
  type GenerationChange,
  type GenerationPlan,
  type BackendGenerator,
  type GeneratedBackendFile,
} from './generation-model.js';

async function prepare(root: string, generator: BackendGenerator, target: BackendTarget) {
  if (generator.target && generator.target !== target)
    throw new Error('Use --target ' + generator.target + ' with --generator ' + generator.id + '.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const { result, gateways } = await inspectBackendProject(fs.root, backendTarget(target));
  if (!result.model)
    throw new Error(
      result.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'),
    );
  const original = createBackendIR(result.model, gateways);
  const encoded = serializeBackendIR(original);
  // Preserve the exporter's original field order when checking the exact bytes of openapi.json.
  const digest = generator.includeOpenApiDigest
    ? hash(encode(openApi(publicContract(original))))
    : undefined;
  const ir = parseBackendIR(JSON.parse(encoded));
  validateGenerator(generator, ir);
  const bindings = bindingReport(result.model);
  const source = generator.source === 'go-module' ? await inspectGoModule(fs, bindings) : undefined;
  const modes = Object.fromEntries(
    ir.requirements.gateways.map((id) => [id, gateways!.get(id)!.mode]),
  );
  const locations = { ...result.model.locations };
  for (const id of ir.requirements.gateways)
    locations['gateway/' + id] = { file: gatewayFile, line: 1, column: 1, start: 0, end: 0 };
  const inputs: unknown[] = source ? [encoded, bindings, source] : [encoded, bindings];
  if (ir.requirements.gateways.length) inputs.push(modes);
  if (digest) inputs.push(digest);
  const revision = hash(encode(inputs));
  const { manifest, files } = renderFiles(
    generator.id,
    target,
    revision,
    locations,
    generator.render(ir, structuredClone(bindings), source, modes, digest),
  );
  const plan = await reviewGeneration(fs, manifest, files);
  return { root: fs.root, plan, files };
}

export async function planBackendGeneration(
  root: string,
  generator: BackendGenerator = typescriptGenerator,
  target: BackendTarget = generator.target ?? 'typescript',
): Promise<GenerationPlan> {
  return (await prepare(root, generator, target)).plan;
}

function checkPlan(plan: GenerationPlan, planId: string) {
  const conflicts = plan.changes.filter((change) => change.kind === 'conflict');
  if (conflicts.length)
    throw new Error(
      'Generation conflict: ' +
        conflicts.map((change) => change.path + ' (' + change.reason + ')').join(', '),
    );
  if (plan.planId !== planId) throw new Error('Stale generation plan. Review the current changes.');
}

export async function applyBackendGeneration(
  root: string,
  planId: string,
  generator: BackendGenerator = typescriptGenerator,
  target: BackendTarget = generator.target ?? 'typescript',
): Promise<GenerationPlan> {
  if (typeof planId !== 'string' || !/^[a-f0-9]{64}$/u.test(planId))
    throw new Error('Provide the reviewed generation plan ID.');
  const prepared = await prepare(root, generator, target);
  const { plan, files } = prepared;
  checkPlan(plan, planId);
  if (plan.changes.some((change) => change.kind !== 'unchanged')) {
    await writeGeneration(prepared.root, plan.manifest.generator, files, async () => {
      checkPlan(await planBackendGeneration(prepared.root, generator, target), planId);
    });
  }
  return plan;
}
