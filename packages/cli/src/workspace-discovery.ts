import { discoverWorkspaceApps, discoveryGuidance } from '@srijika/developer-engine';
import { assertKnownOptions, booleanOption, type ParsedArguments } from './arguments.js';

export async function runWorkspaceDiscover(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['json', 'cargo']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace discover accepts at most one workspace root.');
  const json = booleanOption(parsed, 'json');
  const result = await discoverWorkspaceApps(root, { cargo: booleanOption(parsed, 'cargo') });
  if (result.cargo) {
    const { crates, unknown } = result.cargo;
    if (json) console.log(JSON.stringify(result.cargo, null, 2));
    else {
      for (const crate of crates) {
        console.log(crate.name + ' · ' + crate.id);
        for (const target of crate.targets)
          console.log(
            '  ' +
              target.kind +
              ' ' +
              target.name +
              ' · ' +
              target.file +
              ' · ' +
              target.types.join(', '),
          );
      }
      for (const row of unknown) console.log('? ' + row.file + ' · ' + row.reason);
      if (!crates.length) console.log('No Cargo packages found.');
    }
    return crates.length ? 0 : 1;
  }
  const guidance = discoveryGuidance(result);
  if (json) console.log(JSON.stringify({ ...result, guidance }, null, 2));
  else {
    for (const { id, kind, root } of result.apps) console.log(id + ' · ' + kind + ' · ' + root);
    console.log(guidance);
  }
  return result.apps.length ? 0 : 1;
}
