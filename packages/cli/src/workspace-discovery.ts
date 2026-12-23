import { discoverWorkspaceApps, discoveryGuidance } from '@srijika/developer-engine';
import { assertKnownOptions, booleanOption, type ParsedArguments } from './arguments.js';

export async function runWorkspaceDiscover(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['json']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace discover accepts at most one workspace root.');
  const json = booleanOption(parsed, 'json');
  const result = await discoverWorkspaceApps(root);
  const guidance = discoveryGuidance(result);
  if (json) console.log(JSON.stringify({ ...result, guidance }, null, 2));
  else {
    for (const { id, kind, root } of result.apps) console.log(id + ' · ' + kind + ' · ' + root);
    console.log(guidance);
  }
  return result.apps.length ? 0 : 1;
}
