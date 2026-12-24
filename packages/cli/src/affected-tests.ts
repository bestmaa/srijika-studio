import { reportFlags, reportOptions, testLocation } from './check-report.js';
import { run } from 'node:test';
import {
  SrijikaProjectFileSystem,
  checkReport,
  disclosurePolicy,
  type CheckObservation,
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

async function runNode(
  root: string,
  plan: AffectedTestPlan,
  failures?: { rows: CheckObservation[]; omitted: number },
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const files = new Map<string, string>();
  for (const { file } of plan.tests) {
    if (!/(?:^|\/|\.)(?:test|spec)\.[cm]?[jt]s$/.test(file))
      throw new Error(
        failures
          ? 'Review the selected test files with your project runner.'
          : 'Node execution requires .test or .spec JavaScript or TypeScript files. Review ' +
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
  // Node 22 ignores the runner cwd option. Set it only inside each isolated test process.
  const execArgv = [];
  if (process.cwd() !== fs.root && Number(process.versions.node.split('.')[0]) < 24) {
    const changeDirectory = 'process.chdir(' + JSON.stringify(fs.root) + ');';
    execArgv.push(
      '--import=data:text/javascript;base64,' + Buffer.from(changeDirectory).toString('base64'),
    );
  }
  const stream = run({ files: [...files.keys()], cwd: fs.root, isolation: 'process', execArgv });
  if (failures)
    stream.on('test:fail', ({ file, details, line, column, skip, todo }) => {
      const path = file && files.get(file);
      if (!path || !file || skip || todo || details.type === 'suite') return;
      if (failures.rows.length >= 256) {
        failures.omitted++;
        return;
      }
      failures.rows.push({
        layer: 'test',
        file: path,
        test: path,
        ...testLocation(file, details.error, line, column),
      });
    });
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
  assertKnownOptions(parsed, ['project', 'runner', 'json', 'all', 'investigate', ...reportFlags]);
  const runner = stringOption(parsed, 'runner');
  if (runner !== undefined && runner !== 'node')
    throw new Error('Use --runner node or omit it to plan only.');
  const report = reportOptions(parsed);
  const investigate = booleanOption(parsed, 'investigate');
  if ((report && !runner) || (investigate && !report))
    throw new Error('Use --runner node --report for test reports and --investigate.');
  const all = booleanOption(parsed, 'all'),
    json = booleanOption(parsed, 'json');
  const { graph, root } = await loadProjectImpact(stringOption(parsed, 'project') ?? process.cwd());
  const plan = planAffectedTests(graph, parsed.positionals, all);
  const blocked = plan.mode === 'fallback';
  if (report) {
    await disclosurePolicy(root);
    const failures = { rows: [] as CheckObservation[], omitted: 0 };
    const outcome = ({
      passed,
      failed,
      success,
      unverified,
    }: Awaited<ReturnType<typeof runNode>>) => ({
      passed,
      failed,
      success,
      unverified: unverified.length,
    });
    const first = blocked ? undefined : await runNode(root, plan, failures).catch(() => undefined);
    let investigation;
    if (investigate && first && !first.success && first.failed) {
      try {
        const current = await loadProjectImpact(root);
        investigation =
          current.graph.revision === graph.revision
            ? outcome(await runNode(root, plan))
            : ('unavailable' as const);
      } catch {
        investigation = 'unavailable' as const;
      }
    }
    const nodes = new Map(graph.nodes.map((node) => [node.id, node.location.file]));
    const related = new Map(
      plan.tests.map(({ file, reasons }) => [
        file,
        reasons.map((r) => nodes.get(r.via)).find((path) => path && path !== file),
      ]),
    );
    for (const row of failures.rows) {
      const path = related.get(row.file);
      if (path) row.related = path;
    }
    const result = await checkReport(
      root,
      {
        profile: 'tests',
        status: !first ? 'incomplete' : first.success ? 'passed' : 'failed',
        checked: first ? plan.tests.length : 0,
        counts: {
          planned: plan.tests.length,
          failures: first?.failed ?? 0,
          warnings: plan.warnings.length,
        },
        graph,
        scope: [plan.mode, ...parsed.positionals, ...plan.tests.map((row) => row.file)],
        observations: failures.rows,
        uncollected: failures.omitted,
        ...(first && { execution: outcome(first) }),
        ...(investigation && { investigation }),
      },
      report,
    );
    console.log(JSON.stringify(result));
    return first?.success ? 0 : 1;
  }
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
