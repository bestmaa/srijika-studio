import { writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { withArtifactBuild, withArtifactRead } from './artifact-io.js';
import { base, exists } from './artifact-store.js';
import { digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { snapshotWasmInterfaces } from './wasm-compatibility.js';

const generator = 'wasm-client-v1';

export async function planWasmClient(root: string, module: string) {
  const snapshot = await snapshotWasmInterfaces(root);
  const binding = snapshot.bindings.find((item) => item.module === module);
  if (
    !binding ||
    snapshot.unknown.length ||
    !binding.declarations.length ||
    !/\.(?:mjs|js)$/u.test(module)
  )
    throw new Error('Review a complete WebAssembly interface before generating its client.');
  const planId = digest(JSON.stringify([generator, snapshot.revision, binding]));
  const directory = base + '/web/wasm-' + planId;
  const specifier = posix.relative(directory, module);
  const declarations = binding.declarations
    .map((item) => {
      const parameters = item.parameters.map(
        (param, index) => 'p' + index + (param.optional ? '?' : '') + ': ' + param.type,
      );
      return (
        'export function ' + item.name + '(' + parameters.join(', ') + '): ' + item.returns + ';\n'
      );
    })
    .join('');
  const exportNames = binding.declarations.map((item) => item.name).join(', ');
  const source = 'export { ' + exportNames + ' } from ' + JSON.stringify(specifier) + ';\n';
  const files = [
    { file: directory + '/client.mjs', source },
    { file: directory + '/client.d.mts', source: declarations },
  ];
  return { version: 1 as const, planId, revision: snapshot.revision, module, directory, files };
}

export async function applyWasmClient(root: string, module: string, planId: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const plan = await planWasmClient(fs.root, module);
  if (plan.planId !== planId)
    throw new Error('WebAssembly client plan changed. Review a fresh plan.');
  async function assertFresh() {
    const current = await planWasmClient(fs.root, module);
    if (current.planId !== planId)
      throw new Error('WebAssembly client plan changed. Review a fresh plan.');
    const policy = await disclosurePolicy(fs.root);
    if (
      !plan.files.every(
        ({ file, source }) =>
          policy.allowsPath(file) && source.trimEnd().split('\n').every(policy.allowsText),
      )
    )
      throw new Error('Disclosure rules prevent generating the WebAssembly client.');
  }
  if (await exists(fs, plan.directory)) {
    await withArtifactRead(fs.root, plan.directory, async () => {
      await assertFresh();
      for (const { file, source } of plan.files) {
        if ((await fs.readText(file, 1024 * 1024)).source !== source)
          throw new Error('Existing WebAssembly client differs from its reviewed plan.');
      }
    });
    return { ...plan, status: 'already-generated' as const };
  }
  await withArtifactBuild(
    fs.root,
    plan.directory,
    'web',
    async () => {
      await assertFresh();
      for (const { file, source } of plan.files) {
        await fs.inspectDirectory(plan.directory);
        await writeFile(fs.resolve(file), source, { flag: 'wx', mode: 0o600 });
      }
      await assertFresh();
    },
    plan.files.reduce((bytes, file) => bytes + Buffer.byteLength(file.source), 0),
  );
  return { ...plan, status: 'generated' as const };
}
