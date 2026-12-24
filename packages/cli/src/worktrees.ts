import {
  createGoalWorktree,
  goalWorktreeStatus,
  reviewGoalWorktree,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  stringOption,
  booleanOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWorktrees(parsed: ParsedArguments) {
  const [action, id, ...extra] = parsed.positionals;
  if (!id || extra.length)
    throw new Error(
      'Choose worktrees create <goal>, status <id>, remove <id>, reconcile <id> or detach <id>.',
    );
  assertKnownOptions(parsed, [
    'project',
    'json',
    ...(action === 'status' ? [] : ['approve']),
    ...(action === 'create' ? ['owner', 'revision', 'claim', 'commit'] : []),
  ]);
  booleanOption(parsed, 'json');
  const get = (key: string) => stringOption(parsed, key);
  const need = (key: string) => {
    const value = get(key);
    if (!value) throw new Error('Provide --' + key + '.');
    return value;
  };
  const root = get('project') ?? process.cwd();
  if (action === 'create') {
    console.log(
      JSON.stringify(
        await createGoalWorktree(
          root,
          {
            goal: id,
            owner: need('owner'),
            revision: need('revision'),
            claimId: need('claim'),
            commit: need('commit'),
          },
          get('approve'),
        ),
      ),
    );
  } else if (action === 'status') console.log(JSON.stringify(await goalWorktreeStatus(root, id)));
  else if (action === 'reconcile' || action === 'detach' || action === 'remove')
    console.log(JSON.stringify(await reviewGoalWorktree(root, id, action, get('approve'))));
  else throw new Error('Unknown worktree operation.');
  return 0;
}
