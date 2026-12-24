import { projectCapabilities, projectQueries } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runQuery(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['project', 'query-decisions', 'query-usage', 'json']);
  booleanOption(parsed, 'json');
  const root = stringOption(parsed, 'project') ?? process.cwd();
  const options = {
    queryDecisions: booleanOption(parsed, 'query-decisions'),
    queryUsage: booleanOption(parsed, 'query-usage'),
  };
  const [input, ...more] = parsed.positionals;
  if (!more.length && input === 'capabilities') {
    const result = await projectCapabilities(root, options);
    console.log(JSON.stringify(result));
    return 'code' in result ? 1 : 0;
  }
  let requests: unknown;
  if (!more.length && input && Buffer.byteLength(input) <= 16384) {
    try {
      requests = JSON.parse(input);
    } catch {
      /* Invalid batches receive the same structured error as remote calls. */
    }
  }
  const result = await projectQueries(root, requests, options);
  console.log(JSON.stringify(result));
  return 'code' in result || result.results.some((row) => !row.ok) ? 1 : 0;
}
