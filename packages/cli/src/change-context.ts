import { changeContext, verificationPlan } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

function recommendations(plan: Awaited<ReturnType<typeof verificationPlan>>) {
  console.log('Graph ' + (plan.revision ?? 'unavailable') + ' · ' + plan.mode);
  for (const row of plan.changedOwners)
    console.log(row.file + ' → ' + row.app + (row.owner ? ' · ' + row.owner : ''));
  for (const item of [...plan.components, ...plan.publicRoutes])
    console.log(item.change + ' → ' + item.label + ' (' + item.file + ')');
  console.log('Required unit checks');
  for (const test of plan.requiredUnitChecks) {
    console.log(test.file + ' · Node runner ' + test.runner);
    for (const why of test.reasons)
      console.log('  ' + why.selector + ' → ' + why.via + ' · ' + why.reason);
  }
  console.log('Integration checks');
  for (const item of plan.integrationChecks)
    console.log(
      item.kind +
        ' · ' +
        item.change +
        ' → ' +
        (item.consumer ?? item.label) +
        ' (' +
        item.file +
        ')',
    );
  console.log('Full CI triggers');
  for (const item of plan.fullCiTriggers) console.log(item.reason + ' ' + item.files.join(', '));
  console.log('No checks executed. Keep all required CI checks.');
}

export async function runVerificationPlan(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['project', 'revision', 'json']);
  const plan = await verificationPlan(
    stringOption(parsed, 'project') ?? process.cwd(),
    parsed.positionals,
    stringOption(parsed, 'revision'),
  );
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(plan));
  else recommendations(plan);
  return plan.mode === 'full' ? 1 : 0;
}

export async function runChangeContext(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['project', 'commit', 'working-tree', 'base', 'untracked', 'json']);
  if (parsed.positionals.length) throw new Error('Use --commit <rev> or --working-tree.');
  const commit = stringOption(parsed, 'commit'),
    base = stringOption(parsed, 'base');
  const report = await changeContext(stringOption(parsed, 'project') ?? process.cwd(), {
    ...(commit && { commit }),
    ...(base && { base }),
    workingTree: booleanOption(parsed, 'working-tree'),
    untracked: booleanOption(parsed, 'untracked'),
  });
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(report));
  else {
    const baseline = report.base ?? (report.historyComplete ? 'empty tree' : 'unknown');
    console.log(baseline + ' → ' + (report.commit ?? 'unknown') + ' · ' + report.target);
    if (!report.historyComplete) console.log('Incomplete Git history.');
    for (const item of report.changes)
      console.log(
        item.input +
          ' ' +
          item.status +
          ' ' +
          (item.previous ? item.previous + ' → ' : '') +
          item.file,
      );
    if (report.before) {
      console.log('Possible effects in the earlier graph');
      recommendations(report.before);
    }
    for (const item of report.comparison?.items ?? [])
      console.log(
        item.severity +
          ' · ' +
          item.subject +
          ' · ' +
          item.reason +
          ' (' +
          item.location.file +
          ')',
      );
    console.log('Current recommendations');
    recommendations(report.plan);
  }
  return report.status === 'incomplete' ? 1 : 0;
}
