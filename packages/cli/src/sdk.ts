import { backendTarget, generateSdk } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runSdk(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['language', 'contract', 'target', 'json']);
  const [operation, root = process.cwd(), ...extra] = parsed.positionals;
  const language = stringOption(parsed, 'language');
  const contract = stringOption(parsed, 'contract');
  const target = stringOption(parsed, 'target');
  const json = booleanOption(parsed, 'json');
  if (
    operation !== 'generate' ||
    extra.length ||
    (language !== 'go' && language !== 'rust' && language !== 'python')
  )
    throw new Error('Use sdk generate [api] --language go|rust|python.');

  const result = await generateSdk(root, {
    language,
    ...(contract !== undefined && { contract }),
    ...(target !== undefined && { target: backendTarget(target) }),
  });
  console.log(json ? JSON.stringify(result) : result.directory + ' · ' + result.files.join(', '));
  return 0;
}
