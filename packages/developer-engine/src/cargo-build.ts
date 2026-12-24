import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { storagePreflight } from './artifact-preflight.js';
import { withArtifactBuild, withArtifactRead } from './artifact-io.js';
import type { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { prepareCargoBuild } from './cargo-build-plan.js';
import type { CargoBuildStep, CargoBuildOptions } from './cargo-build-matrix.js';
export { planCargoBuild } from './cargo-build-plan.js';
export type * from './cargo-build-matrix.js';

export interface CargoBuildHost {
  fingerprints(
    step: CargoBuildStep,
  ): Promise<{ compiler: string; environment: string; generator?: string }>;
  build(step: CargoBuildStep, inputs: ReadonlyMap<string, Uint8Array>): Promise<Uint8Array>;
  verify(step: CargoBuildStep, artifact: Uint8Array): Promise<boolean>;
  publish?(step: CargoBuildStep, artifact: Uint8Array): Promise<void>;
}
const max = 32 * 1024 * 1024;
const sha = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
function proof(step: CargoBuildStep, inputs: ReadonlyMap<string, Uint8Array>, body: Uint8Array) {
  return JSON.stringify({
    version: 1,
    key: step.inputRevision,
    dependencies: [...inputs.values()].map(sha),
    bytes: body.byteLength,
    sha256: sha(body),
  });
}
async function recover(fs: FS, step: CargoBuildStep, inputs: ReadonlyMap<string, Uint8Array>) {
  return withArtifactRead(fs.root, step.output, async () => {
    const metadata = (await fs.readText(step.output + '/metadata.json', 16384)).source;
    const { data } = await fs.readBytes(step.output + '/archive.bin', max);
    if (data.byteLength && metadata === proof(step, inputs, data)) return data;
  }).catch(() => undefined);
}
async function save(
  fs: FS,
  step: CargoBuildStep,
  inputs: ReadonlyMap<string, Uint8Array>,
  body: Uint8Array,
) {
  const meta = proof(step, inputs, body);
  await withArtifactBuild(
    fs.root,
    step.output,
    'cache',
    async () => {
      for (const [name, data] of [
        ['archive.bin', body],
        ['metadata.json', meta],
      ] as const) {
        await fs.inspectDirectory(step.output);
        await writeFile(fs.resolve(step.output + '/' + name), data, { flag: 'wx', mode: 0o600 });
      }
      if (sha((await fs.readBytes(step.output + '/archive.bin', max)).data) !== sha(body))
        throw new Error('Cargo output changed.');
    },
    body.byteLength + Buffer.byteLength(meta),
  );
}
const copy = (bytes: Uint8Array) => new Uint8Array(bytes);
export async function runCargoBuild(
  root: string,
  options: CargoBuildOptions & { planId: string },
  host: CargoBuildHost,
) {
  const reviewed = options.planId;
  const { fs, plan, assertFresh } = await prepareCargoBuild(root, options);
  if (reviewed !== plan.planId) throw new Error('Cargo plan changed. Review a fresh plan.');
  async function current(step: CargoBuildStep) {
    const tools = await host.fingerprints(structuredClone(step));
    if (
      tools.compiler !== plan.compiler ||
      tools.environment !== plan.environment ||
      (step.kind === 'bindings' && tools.generator !== step.target.generator)
    )
      throw new Error('Build environment changed.');
    await assertFresh();
  }
  const results: {
    id: string;
    status: 'built' | 'restored';
    bytes: number;
    sha256: string;
    cached: boolean;
  }[] = [];
  const outputs = new Map<string, Uint8Array>();
  let total = 0;
  for (const step of plan.steps) {
    await current(step);
    const inputs = new Map(step.dependencies.map((id) => [id, outputs.get(id)!]));
    const hit = plan.cache === 'local' ? await recover(fs, step, inputs) : undefined;
    if (!hit) await storagePreflight(fs.root);
    const result =
      hit ??
      (await host.build(
        structuredClone(step),
        new Map([...inputs].map(([id, value]) => [id, copy(value)])),
      ));
    if (
      !(result instanceof Uint8Array) ||
      !result.byteLength ||
      result.byteLength > max ||
      (total += result.byteLength) > 128 * 1024 * 1024
    )
      throw new Error('Empty or oversized Cargo artifact.');
    const body = copy(result);
    if (!(await host.verify(structuredClone(step), copy(body))))
      throw new Error('Cargo verification failed.');
    await current(step);
    let cached = !!hit;
    if (!hit && plan.cache === 'local')
      cached = await save(fs, step, inputs, body).then(
        () => true,
        () => false,
      );
    outputs.set(step.id, body);
    await current(step);
    await host.publish?.(structuredClone(step), copy(body));
    results.push({
      id: step.id,
      status: hit ? 'restored' : 'built',
      bytes: body.byteLength,
      sha256: sha(body),
      cached,
    });
  }
  await assertFresh();
  return { version: 1 as const, planId: plan.planId, results, bytes: total };
}
