import {
  planWorkspaceBuild,
  runWorkspaceBuild,
  type WorkspaceBuildHooks,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWorkspaceBuildCommand(
  parsed: ParsedArguments,
  hooks?: WorkspaceBuildHooks,
) {
  assertKnownOptions(parsed, ['changed', 'full', 'apply', 'json', 'cache', 'cache-from']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace build accepts at most one workspace root.');
  const changed = stringOption(parsed, 'changed')?.split(',');
  const cache = stringOption(parsed, 'cache') ?? 'off';
  if (cache !== 'local' && cache !== 'off') throw new Error('Use --cache local or --cache off.');
  const cacheFrom = stringOption(parsed, 'cache-from');
  const options: Parameters<typeof planWorkspaceBuild>[1] = {
    cache,
    ...(cacheFrom !== undefined && { cacheFrom }),
    full: booleanOption(parsed, 'full'),
    ...(changed && { changed }),
  };
  const reviewed = stringOption(parsed, 'apply');
  const json = booleanOption(parsed, 'json');
  if (reviewed !== undefined) {
    const result = await runWorkspaceBuild(root, { ...options, planId: reviewed }, hooks);
    if (json) console.log(JSON.stringify(result));
    else
      for (const target of result.results)
        console.log([target.id, target.status, target.message].filter(Boolean).join(' · '));
    return result.passed ? 0 : 1;
  }
  const plan = await planWorkspaceBuild(root, options);
  if (json) console.log(JSON.stringify(plan));
  else {
    console.log(plan.mode + ' workspace build plan · ' + plan.planId);
    if (plan.cache === 'local')
      console.log(
        'Verified local build cache' +
          (plan.cacheSource ? ' from selected worktree ' + plan.cacheSource : ''),
      );
    if (plan.fallback) console.log('Unresolved scope requires full verification.');
    for (const target of plan.targets) {
      console.log(target.id + ' · ' + target.check.join(', ') + ' · ' + target.build);
      for (const reason of target.reasons) console.log('  ' + reason);
      for (const script of [target.typecheck, target.buildScript])
        if (script)
          for (const step of script.lifecycle) console.log('  ' + script.manager + ' ' + step);
    }
    if (!plan.complete) console.log('Manual or withheld targets need separate verification.');
  }
  return 0;
}
