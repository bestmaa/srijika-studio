import { syncMixedWorkspace } from '@srijika/developer-engine/workspace-sync';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWorkspaceSync(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['apply', 'move', 'json', 'dry-run']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace sync accepts at most one workspace root.');
  const apply = stringOption(parsed, 'apply');
  const move = stringOption(parsed, 'move');
  if (booleanOption(parsed, 'dry-run') && apply) throw new Error('Choose --dry-run or --apply.');
  const result = await syncMixedWorkspace({ root, ...(apply && { apply }), ...(move && { move }) });
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(result, null, 2));
  else {
    for (const app of result.added) console.log('+ ' + app.id + ' (' + app.kind + ') ' + app.root);
    for (const app of result.removed) console.log('- ' + app.id + ' ' + app.root);
    for (const app of result.moved) console.log('→ ' + app.id + ' ' + app.from + ' → ' + app.to);
    for (const conflict of result.conflicts) console.log('Blocked: ' + conflict);
    if (!result.conflicts.length) {
      if (!result.changedFiles.length) console.log('Workspace registry is up to date.');
      else if (result.applied) console.log('Updated srijika.workspace.json.');
      else
        console.log(
          'To update srijika.workspace.json, omit --dry-run and repeat with --apply ' +
            result.revision,
        );
    }
  }
  return result.conflicts.length ? 1 : 0;
}
