import { generateServiceBindings, verifyWorkspaceContract } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWorkspaceServices(parsed: ParsedArguments) {
  const [operation, root = process.cwd(), ...extra] = parsed.positionals;
  const json = booleanOption(parsed, 'json');
  const bind = operation === 'bind';
  assertKnownOptions(parsed, bind ? ['app', 'json'] : ['app', 'previous', 'json']);
  const id = stringOption(parsed, 'app');
  if (extra.length || !id) throw new Error('Select one registry root and an --app ID.');
  if (bind) {
    const out = await generateServiceBindings(root, id);
    console.log(
      json ? JSON.stringify(out) : out.directory + ' · ' + out.services.length + ' services',
    );
    return 0;
  }
  const previous = stringOption(parsed, 'previous');
  if (!previous) throw new Error('Supply a workspace-relative approved contract with --previous.');
  const report = await verifyWorkspaceContract(root, id, previous);
  if (json) console.log(JSON.stringify(report));
  else {
    console.log(
      id +
        ' · ' +
        (report.passed ? 'compatible' : 'breaking') +
        ' · declared consumers ' +
        (report.consumers.join(', ') || 'none'),
    );
    for (const change of report.breakingChanges)
      console.log(change.resource + ' · ' + change.reason);
  }
  return report.passed ? 0 : 1;
}
