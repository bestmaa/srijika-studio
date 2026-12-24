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
  assertKnownOptions(parsed, ['changed', 'full', 'apply', 'json']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace build accepts at most one workspace root.');
  const changed = stringOption(parsed, 'changed')?.split(',');
  const options = { full: booleanOption(parsed, 'full'), ...(changed && { changed }) };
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
