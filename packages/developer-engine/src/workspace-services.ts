import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { parseMixedWorkspace, validateMixedWorkspace, type MixedApp } from './mixed-workspace.js';
import { manifest, checkPath } from './workspace-markers.js';
import { digest } from './backend/impact.js';
import { inspectBackendIR } from './backend/ir.js';
import { backendScope } from './backend/selection.js';
import { clientArtifacts } from './backend/client-artifact.js';
import { publicContract, breakingChanges } from './backend/public-contract.js';
import { publish } from './backend/export.js';
import { disclosurePolicy } from './disclosure.js';

async function registry(root: string, id: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const { source } = await fs.readText(manifest, 256 * 1024);
  const data = parseMixedWorkspace(source);
  await validateMixedWorkspace(fs, data);
  const current = data.apps.find((a) => a.id === id);
  if (!current) throw new Error('Select a registered application with --app.');
  const policy = await disclosurePolicy(fs.root);
  const assertVisible = async (app: MixedApp) => {
    const child = await disclosurePolicy(fs.resolve(app.root));
    const values = [app.id, app.root, app.owner, app.contractVersion, app.mount];
    if (!policy.allowsPath(app.root) || values.some((value) => value && !child.allowsText(value)))
      throw new Error('A selected application is withheld by disclosure policy.');
    return child;
  };
  await assertVisible(current);
  const fresh = async () => {
    if ((await fs.readText(manifest, 256 * 1024)).source !== source)
      throw new Error('Registry changed during service resolution.');
  };
  return { fs, current, apps: data.apps, assertVisible, fresh, policy };
}

async function contractFor(fs: SrijikaProjectFileSystem, app: MixedApp) {
  if (app.kind !== 'api' && app.kind !== 'service')
    throw new Error('Select a service or API with a public contract.');
  const scope = await backendScope(fs.resolve(app.root));
  if (scope.mode === 'architecture-only')
    throw new Error('Architecture-only services have no managed contract.');
  const result = await inspectBackendIR(scope.apiRoot, scope.target);
  if (!result.ir) throw new Error('Check the public declarations for ' + app.id + '.');
  return publicContract(result.ir);
}

export async function generateServiceBindings(root: string, id: string) {
  const { fs, current, apps, assertVisible, fresh } = await registry(root, id);
  const providers = apps.filter(
    (a) => current.dependsOn?.includes(a.id) && ['api', 'service'].includes(a.kind),
  );
  if (!providers.length)
    throw new Error('Declare an API or service in dependsOn before generating bindings.');
  const files: Record<string, string> = {};
  const imports: string[] = [],
    options: string[] = [],
    entries: string[] = [];
  const services = [];
  for (const [i, app] of providers.entries()) {
    const provider = await assertVisible(app);
    const consumer = await assertVisible(current);
    if (
      [app.id, app.owner, app.contractVersion, app.mount].some(
        (value) => value && !consumer.allowsText(value),
      )
    )
      throw new Error('A service binding is withheld by disclosure policy.');
    const contract = await contractFor(fs, app);
    const folder = 'services/' + app.id;
    const serialized = JSON.stringify(contract, null, 2) + '\n';
    const snapshot = { version: 1, service: app.id, mount: app.mount ?? '/', contract };
    const view = JSON.stringify(snapshot);
    if (!provider.allowsText(view) || !consumer.allowsText(view))
      throw new Error('A service contract is withheld by disclosure policy.');
    files[folder + '/binding.json'] = JSON.stringify(snapshot, null, 2) + '\n';
    files[folder + '/contract.json'] = serialized;
    for (const [name, body] of Object.entries(clientArtifacts(contract)))
      files[folder + '/' + name] = body;
    const key = JSON.stringify(app.id);
    imports.push(
      'import {createClient as create' +
        i +
        ',type ClientOptions as Options' +
        i +
        "} from './" +
        folder +
        "/client.js';",
    );
    options.push('  ' + key + ': Omit<Options' + i + ', "mount">;');
    entries.push(
      '    ' +
        key +
        ': create' +
        i +
        '({...options[' +
        key +
        '],mount:' +
        JSON.stringify(app.mount ?? '/') +
        '}),',
    );
    services.push({
      id: app.id,
      owner: app.owner,
      contractVersion: app.contractVersion,
      mount: app.mount ?? '/',
      contractHash: digest(serialized),
    });
  }
  files['services.ts'] =
    imports.join('\n') +
    '\nexport function createServices(options:{\n' +
    options.join('\n') +
    '\n}) {\n  return {\n' +
    entries.join('\n') +
    '\n  };\n}\n';
  files['services.json'] = JSON.stringify({ version: 1, consumer: id, services }, null, 2) + '\n';
  const revision = digest(JSON.stringify(files));
  await fresh();
  const directory = await publish(fs, 'bindings', revision, files);
  return { revision, directory, services, files: Object.keys(files) };
}

export async function verifyWorkspaceContract(root: string, id: string, previous: string) {
  const { fs, current, apps, assertVisible, fresh, policy } = await registry(root, id);
  checkPath(previous);
  if (!policy.allowsPath(previous)) throw new Error('Baseline withheld by disclosure policy.');
  if (previous.split('/').some((s) => !s || s === '..' || s === '.'))
    throw new Error('Select a workspace-relative public baseline.');
  let before: unknown;
  try {
    before = JSON.parse((await fs.readText(previous, 2 * 1024 * 1024)).source);
  } catch {
    throw new Error('Unable to read an approved public baseline.');
  }
  let mountChanged = false;
  if (before && typeof before === 'object' && 'contract' in before) {
    const snapshot = before as Record<string, unknown>;
    if (
      snapshot['version'] !== 1 ||
      snapshot['service'] !== id ||
      typeof snapshot['mount'] !== 'string' ||
      Object.keys(snapshot).length !== 4
    )
      throw new Error('Expected a version 1 binding for the selected service.');
    mountChanged = snapshot['mount'] !== (current.mount ?? '/');
    before = snapshot['contract'];
  }
  const contract = await contractFor(fs, current);
  const changes = breakingChanges(before, contract);
  if (mountChanged) changes.push({ resource: id, operations: [], reason: 'Service mount changed' });
  const rule = await assertVisible(current);
  if (!rule.allowsText(JSON.stringify(changes)))
    throw new Error('Changes withheld by disclosure policy.');
  const affected = new Set([id]);
  for (const dependency of affected)
    for (const app of apps) if (app.dependsOn?.includes(dependency)) affected.add(app.id);
  for (const app of apps)
    if (affected.has(app.id)) {
      await assertVisible(app);
      if (!rule.allowsText(app.id)) throw new Error('A consumer is withheld by disclosure policy.');
    }
  await fresh();
  return {
    service: id,
    contractVersion: current.contractVersion,
    consumers: [...affected].slice(1).sort(),
    breakingChanges: changes,
    passed: !changes.length,
  };
}
