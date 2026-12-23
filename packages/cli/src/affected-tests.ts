import { run } from 'node:test';
import {
  SrijikaProjectFileSystem,
  loadProjectImpact,
  planAffectedTests,
  type AffectedTestPlan,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

async function runNode(root: string, plan: AffectedTestPlan) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const files = new Map<string, string>();
  for (const { file } of plan.tests) {
    if (!/(?:^|\/|\.)(?:test|spec)\.[cm]?[jt]s$/.test(file))
      throw new Error(
        'Node execution requires .test or .spec JavaScript or TypeScript files. Review ' +
          file +
          ' with your project runner.',
      );
    if ((await fs.inspectRegularFile(file)).nlink !== 1)
      throw new Error('Test files must not have multiple links.');
    files.set(fs.resolve(file), file);
  }
  const missing = new Set(files.values());
  let success = false,
    passed = 0,
    failed = 0;
  const stream = run({ files: [...files.keys()], cwd: root, isolation: 'process' });
  stream.on('test:summary', ({ file, success: ok, counts }) => {
    if (file === undefined) {
      success = ok;
      failed = Math.max(0, counts.tests - counts.passed - counts.skipped - counts.todo);
    } else {
      const path = files.get(file);
      if (path && counts.passed > 0) {
        missing.delete(path);
        passed += counts.passed;
      }
    }
  });
  await new Promise<void>((resolve, reject) => {
    stream.once('error', reject);
    stream.once('end', resolve);
    stream.resume();
  });
  return {
    runner: 'node',
    success: success && !missing.size && !failed,
    passed,
    failed,
    unverified: [...missing],
  };
}

export async function runAffectedTests(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['project', 'runner', 'json', 'all']);
  const runner = stringOption(parsed, 'runner');
  if (runner !== undefined && runner !== 'node')
    throw new Error('Use --runner node or omit it to plan only.');
  const all = booleanOption(parsed, 'all'),
    json = booleanOption(parsed, 'json');
  const { graph, root } = await loadProjectImpact(stringOption(parsed, 'project') ?? process.cwd());
  const plan = planAffectedTests(graph, parsed.positionals, all);
  const blocked = plan.mode === 'fallback';
  const execution = runner && !blocked ? await runNode(root, plan) : undefined;
  if (json) console.log(JSON.stringify({ ...plan, execution: execution ?? null }));
  else {
    console.log(plan.mode + ' · ' + plan.tests.length + ' indexed test files');
    for (const { file, reasons } of plan.tests) {
      console.log(file);
      for (const why of reasons)
        console.log('  ' + why.selector + ' → ' + why.via + ' · ' + why.reason);
    }
    for (const warning of plan.warnings) console.log(warning);
    if (blocked) console.log('Selection incomplete. Run the project suite or review --all.');
    if (execution) {
      console.log('Node · ' + execution.passed + ' passed · ' + execution.failed + ' failed');
      for (const file of execution.unverified) console.log('No confirmed passing tests in ' + file);
    } else console.log('No tests executed.');
  }
  return blocked || execution?.success === false ? 1 : 0;
}
