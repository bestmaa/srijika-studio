import { downloadRegistryModule, inspectRegistryModule } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';

export const networkHelp = `
  srijika module registry view|download <name> --release <version> --registry-id <id> --origin <url> --key <public-key> [--cache only] [--project <dir>] [--json]
    download requires --sha256 <digest> --out <file.sjm>`;

function required(parsed: ParsedArguments, name: string) {
  const value = stringOption(parsed, name);
  if (!value) throw new Error('Choose --' + name + '.');
  return value;
}

async function registry(parsed: ParsedArguments, root: string) {
  const [, action, name, ...extra] = parsed.positionals;
  if (!name || extra.length || (action !== 'view' && action !== 'download'))
    throw new Error('Choose registry view|download and one module name.');
  const common = ['project', 'json', 'release', 'origin', 'registry-id', 'key', 'cache'];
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
  if (action === 'view') return inspectRegistryModule(root, selection);
  return downloadRegistryModule(root, {
    ...selection,
    sha256: required(parsed, 'sha256'),
    output: required(parsed, 'out'),
  });
}

export async function runModuleNetwork(parsed: ParsedArguments) {
  const root = stringOption(parsed, 'project') ?? process.cwd();
  const json = booleanOption(parsed, 'json');
  if (parsed.positionals[0] !== 'registry') throw new Error('Unknown network command.');
  const result = await registry(parsed, root);
  console.log(JSON.stringify(result, null, json ? 0 : 2));
  return 0;
}
