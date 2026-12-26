import {
  processProjectIntent,
  readConnectedRegistry,
  startProjectConnection,
  approveProjectConnection,
  projectConnectionStatus,
  syncProjectInventory,
  disconnectProject,
  downloadRegistryModule,
  inspectRegistryModule,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';

export const networkHelp = `
  srijika module registry view|download <name> --release <version> --registry-id <id> --origin <url> --key <public-key> [--cache only | --device <connection-id>] [--project <dir>] [--json]
    download requires --sha256 <digest> --out <file.sjm>
  srijika module connect --project <dir> --origin <url> --organization <id> --project-id <id> --scope inventory|actions [--json]
  srijika module device status|approve|sync --project <dir> [--json]
  srijika module process --project <dir> [--plan-id <id>] [--json]
  srijika module disconnect --project <dir> [--json]`;

function required(parsed: ParsedArguments, name: string) {
  const value = stringOption(parsed, name);
  if (!value) throw new Error('Choose --' + name + '.');
  return value;
}

async function registry(parsed: ParsedArguments, root: string) {
  const [, action, name, ...extra] = parsed.positionals;
  if (!name || extra.length || (action !== 'view' && action !== 'download'))
    throw new Error('Choose registry view|download and one module name.');
  const common = ['project', 'json', 'release', 'origin', 'registry-id', 'key', 'cache', 'device'];
  assertKnownOptions(parsed, action === 'view' ? common : [...common, 'sha256', 'out']);
  const cache = stringOption(parsed, 'cache');
  if (cache !== undefined && cache !== 'only')
    throw new Error('Use --cache only for offline access.');
  const origin = required(parsed, 'origin');
  const token = cache ? undefined : process.env['SRIJIKA_REGISTRY_TOKEN'];
  if (token && origin !== process.env['SRIJIKA_REGISTRY_ORIGIN'])
    throw new Error('Bind the registry credential to this exact SRIJIKA_REGISTRY_ORIGIN.');
  const selection = {
    name,
    origin,
    version: required(parsed, 'release'),
    registryId: required(parsed, 'registry-id'),
    publicKey: required(parsed, 'key'),
    offline: !!cache,
    ...(token && { token }),
  };
  const device = stringOption(parsed, 'device');
  if (device !== undefined) {
    if (!device || token || cache) throw new Error('Choose one registry authorization method.');
    return readConnectedRegistry(
      required(parsed, 'project'),
      device,
      selection,
      action === 'view'
        ? undefined
        : { sha256: required(parsed, 'sha256'), output: required(parsed, 'out') },
    );
  }
  if (action === 'view') return inspectRegistryModule(root, selection);
  return downloadRegistryModule(root, {
    ...selection,
    sha256: required(parsed, 'sha256'),
    output: required(parsed, 'out'),
  });
}

async function connection(parsed: ParsedArguments) {
  const root = required(parsed, 'project');
  const [action, subcommand, ...extra] = parsed.positionals;
  if (extra.length || (action !== 'device' && subcommand !== undefined))
    throw new Error('Unexpected connection arguments.');
  const common = ['project', 'json'];
  if (action === 'connect') {
    assertKnownOptions(parsed, [...common, 'origin', 'organization', 'project-id', 'scope']);
    const scope = required(parsed, 'scope');
    if (scope !== 'inventory' && scope !== 'actions')
      throw new Error('Choose inventory or actions.');
    return startProjectConnection(root, {
      origin: required(parsed, 'origin'),
      organizationId: required(parsed, 'organization'),
      projectId: required(parsed, 'project-id'),
      scope,
    });
  }
  if (action === 'process') {
    assertKnownOptions(parsed, [...common, 'plan-id']);
    return processProjectIntent(root, stringOption(parsed, 'plan-id'));
  }
  assertKnownOptions(parsed, common);
  if (action === 'disconnect') return disconnectProject(root);
  if (action !== 'device') throw new Error('Unknown connection command.');
  if (!subcommand || subcommand === 'status') return projectConnectionStatus(root);
  if (subcommand === 'approve') return approveProjectConnection(root);
  if (subcommand === 'sync') return syncProjectInventory(root);
  throw new Error('Choose device status, approve or sync.');
}

export async function runModuleNetwork(parsed: ParsedArguments) {
  const root = stringOption(parsed, 'project') ?? process.cwd();
  const json = booleanOption(parsed, 'json');
  const result =
    parsed.positionals[0] === 'registry' ? await registry(parsed, root) : await connection(parsed);
  console.log(JSON.stringify(result, null, json ? 0 : 2));
  return 0;
}
