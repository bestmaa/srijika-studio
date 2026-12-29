import { backendTarget, readProjectFocus } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runFocus(parsed: ParsedArguments) {
  const numeric = ['tokens', 'limit', 'layer', 'offset'];
  assertKnownOptions(parsed, [
    'project',
    'app',
    'target',
    'json',
    'expand',
    'revision',
    ...numeric,
  ]);
  booleanOption(parsed, 'json');
  const [goal, ...extra] = parsed.positionals;
  if (!goal || extra.length) throw new Error('Enter one quoted task goal.');
  const app = stringOption(parsed, 'app');
  const target = stringOption(parsed, 'target');
  const expand = stringOption(parsed, 'expand');
  const revision = stringOption(parsed, 'revision');
  const numbers = Object.fromEntries(
    numeric.flatMap((name) => {
      const value = stringOption(parsed, name);
      if (value === undefined) return [];
      if (!/^\d+$/.test(value)) throw new Error(`Use a whole number for --${name}.`);
      return [[name, Number(value)]];
    }),
  );
  const result = await readProjectFocus(stringOption(parsed, 'project') ?? process.cwd(), goal, {
    ...numbers,
    ...(app !== undefined && { app }),
    ...(target !== undefined && { target: backendTarget(target) }),
    ...(expand !== undefined && { expand }),
    ...(revision !== undefined && { revision }),
  });
  console.log(JSON.stringify(result));
  return 0;
}
