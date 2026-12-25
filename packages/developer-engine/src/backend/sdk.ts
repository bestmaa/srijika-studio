import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { checkPath } from '../workspace-markers.js';
import { digest } from './impact.js';
import { backendScope } from './selection.js';
import { type BackendTarget } from './binding-plan.js';
import { inspectBackendIR } from './ir.js';
import { readPublicContract } from './contract-comparison.js';
import { publicContract, type PublicContract } from './public-contract.js';
import { operationRoute } from './resource.js';
import { publish } from './export.js';
import { pythonSdk } from './sdk-python.js';
import { goSdk } from './sdk-go.js';
import { rustSdk } from './sdk-rust.js';

export interface SdkOptions {
  language: 'go' | 'rust' | 'python';
  target?: BackendTarget;
  contract?: string;
}

async function readSource(fs: SrijikaProjectFileSystem, options: SdkOptions) {
  if (options.contract !== undefined) {
    if (options.target)
      throw new Error('Choose --contract for a public snapshot or --target for declarations.');
    checkPath(options.contract);
    if (options.contract.split('/').some((part) => !part || part === '..' || part === '.'))
      throw new Error('Supply a relative contract path.');
    const { source } = await fs.readText(options.contract, 2 * 1024 * 1024);
    return readPublicContract(JSON.parse(source));
  }
  const scope = await backendScope(fs.root, options.target);
  if (scope.mode === 'architecture-only')
    throw new Error('Supply a public snapshot with --contract for an architecture-only API.');
  const result = await inspectBackendIR(scope.apiRoot, scope.target);
  if (!result.ir) throw new Error('Resolve backend diagnostics before generating the client.');
  return publicContract(result.ir);
}

function validate(contract: PublicContract) {
  let count = 0;
  for (const [id, resource] of Object.entries(contract.resources)) {
    for (const [name, operation] of Object.entries(resource.operations)) {
      const route = operationRoute(id, name);
      if (name.length > 128 || operation.method !== route.method || operation.path !== route.path)
        throw new Error('Expected canonical public operation routes.');
      if (++count > 2048) throw new Error('Generate clients for a smaller public contract.');
    }
  }
  if (!count) throw new Error('Declare a public operation before generating a client.');
}

export async function generateSdk(root: string, options: SdkOptions) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const contract = await readSource(fs, options);
  validate(contract);
  const generator =
    options.language === 'go'
      ? goSdk
      : options.language === 'rust'
        ? rustSdk
        : options.language === 'python'
          ? pythonSdk
          : undefined;
  if (!generator) throw new Error('Choose go, rust or python as the client language.');
  const files = generator(contract);
  files['contract.json'] = JSON.stringify(contract, null, 2) + '\n';
  const revision = digest(JSON.stringify([options.language, files]));
  const directory = await publish(fs, 'sdk', revision, files);
  return { language: options.language, revision, directory, files: Object.keys(files) };
}
