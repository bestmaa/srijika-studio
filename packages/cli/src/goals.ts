import {
  goalSnapshot,
  goalProgress,
  goalDashboard,
  createGoals,
  checkpointGoal,
  type GoalAction,
  type GoalRequirement,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

function requirements(raw: string | undefined): GoalRequirement[] {
  if (raw === undefined) return [];
  const list = raw.split(',');
  if (!list.every((value) => value === 'approval' || value === 'device' || value === 'credential'))
    throw new Error('Use credential, device or approval.');
  return list;
}

export async function runGoals(parsed: ParsedArguments) {
  const [action = 'status', id, ...extra] = parsed.positionals;
  const shared = ['project', 'json'];
  const option = (key: string) => stringOption(parsed, key);
  const root = option('project') ?? process.cwd();
  const required = (key: string) => {
    const value = option(key);
    if (!value) throw new Error('Supply --' + key + '.');
    return value;
  };
  if (action === 'dashboard') {
    assertKnownOptions(parsed, [...shared, 'limit', 'offset', 'page-revision', 'storage']);
    const report = await goalDashboard(root, {
      ...(id !== undefined && { ids: [id, ...extra] }),
      limit: Number(option('limit') ?? 10),
      offset: Number(option('offset') ?? 0),
      ...(parsed.options.has('page-revision') && { pageRevision: required('page-revision') }),
      includeStorage: booleanOption(parsed, 'storage'),
    });
    console.log(JSON.stringify(report));
    return 0;
  }
  if (action === 'progress') {
    assertKnownOptions(parsed, [...shared, 'limit', 'offset', 'page-revision']);
    const report = await goalProgress(root, {
      ...(id !== undefined && { ids: [id, ...extra] }),
      limit: Number(option('limit') ?? 10),
      offset: Number(option('offset') ?? 0),
      ...(parsed.options.has('page-revision') && { pageRevision: required('page-revision') }),
    });
    console.log(JSON.stringify(report));
    return 0;
  }
  if (extra.length || (action === 'status' ? id !== undefined : !id))
    throw new Error('Choose goals status or one action and a goal ID.');
  if (action === 'status') {
    assertKnownOptions(parsed, shared);
    console.log(JSON.stringify(await goalSnapshot(root)));
    return 0;
  }
  if (action === 'create') {
    assertKnownOptions(parsed, [
      ...shared,
      'title',
      'criteria',
      'depends-on',
      'requires',
      'retries',
    ]);
    const result = await createGoals(root, [
      {
        id: id!,
        title: required('title'),
        criteria: required('criteria').split('|'),
        dependsOn: option('depends-on')?.split(',') ?? [],
        requires: requirements(option('requires')),
        retries: Number(option('retries') ?? 2),
      },
    ]);
    console.log(JSON.stringify(result[0]));
    return 0;
  }
  const keys: Record<GoalAction, string[]> = {
    start: ['confirmed'],
    pause: [],
    resume: ['confirmed'],
    checkpoint: ['step', 'confirmed'],
    block: ['missing'],
    fail: [],
    cancel: [],
    verify: ['proof', 'confirmed'],
    revalidate: [],
  };
  if (!Object.hasOwn(keys, action)) throw new Error('Unknown goal action.');
  assertKnownOptions(parsed, [...shared, 'revision', ...keys[action as GoalAction]]);
  const confirmed = requirements(option('confirmed'));
  const result = await checkpointGoal(
    root,
    id!,
    {
      action: action as GoalAction,
      revision: required('revision'),
      ...(action === 'checkpoint' && { step: required('step') }),
      ...(action === 'verify' && { evidence: required('proof').split('|') }),
      ...(action === 'block' && { blocker: requirements(required('missing'))[0]! }),
    },
    { ready: (item) => Promise.resolve(confirmed.includes(item)) },
  );
  console.log(JSON.stringify(result));
  return result.state === 'failed' || result.state === 'blocked' ? 1 : 0;
}
