import { SrijikaProjectFileSystem } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';
import { trace, ensure, readJson } from './schema.js';
import { capture } from './measure.js';
import { analyze, budget } from './report.js';

function display(report: ReturnType<typeof analyze>, preview: boolean) {
  const lines = [
    preview ? 'Performance recommendations (preview only)' : 'Performance · ' + report.target,
  ];
  for (const g of report.groups)
    lines.push(
      g.operation +
        ' [' +
        g.phase +
        '] ' +
        g.count +
        ' samples, median ' +
        g.medianMs +
        ' ms, p95 ' +
        (g.p95Ms === null ? 'requires 20 samples' : g.p95Ms + ' ms') +
        ', failures ' +
        g.failed,
    );
  for (const f of report.findings)
    lines.push(
      [
        f.code,
        f.operation,
        f.phase,
        f.file ? f.file + ':' + f.line : '',
        '(' + f.count + ')',
        f.message,
      ]
        .filter(Boolean)
        .join(' '),
    );
  if (report.passed) lines.push('No findings for the supplied measurements.');
  return lines.join('\n');
}

export async function runPerformance(parsed: ParsedArguments): Promise<number> {
  const [action, path, ...extra] = parsed.positionals;
  ensure(
    action && ['trace', 'inspect', 'benchmark', 'check', 'fix'].includes(action) && !extra.length,
    'command',
  );
  const live = action === 'trace' || action === 'benchmark';
  const canFail = action === 'benchmark' || action === 'check';
  const flags = [
    'json',
    'project',
    ...(live ? ['url', 'runs', 'operation'] : []),
    ...(canFail ? ['strict'] : []),
    ...(action === 'fix' ? ['preview'] : []),
    ...(action === 'trace' ? [] : ['budget', 'baseline']),
  ];
  assertKnownOptions(parsed, flags);
  for (const option of parsed.options.values()) {
    ensure(option === true || option.trim().length > 0, 'blank option');
  }
  if (path !== undefined) ensure(path.trim().length > 0, 'blank path');
  const json = booleanOption(parsed, 'json');
  const strict = booleanOption(parsed, 'strict');
  const preview = booleanOption(parsed, 'preview');
  if (action === 'fix' && !preview)
    throw new Error('Use performance fix --preview. This command never edits files.');
  const address = stringOption(parsed, 'url');
  const runs = stringOption(parsed, 'runs');
  const operation = stringOption(parsed, 'operation');
  ensure(!(runs || operation) || address, 'measurement flags without --url');
  ensure(
    !(address && path) && (!address || !parsed.options.has('project') || action !== 'trace'),
    'input options',
  );
  if (action === 'trace' && !address)
    throw new Error('Use performance trace --url http://127.0.0.1:3000/healthz.');
  const fs = await SrijikaProjectFileSystem.open(stringOption(parsed, 'project') ?? process.cwd());
  const input = address
    ? await capture(address, runs ?? '6', operation)
    : trace(await readJson(fs, path ?? 'srijika.trace.json'));
  if (action === 'trace') {
    console.log(JSON.stringify(input));
    return 0;
  }
  const config = stringOption(parsed, 'budget');
  const base = stringOption(parsed, 'baseline');
  const settings =
    config || (await fs.isRegularFile('srijika.performance.json'))
      ? budget(await readJson(fs, config ?? 'srijika.performance.json'))
      : undefined;
  const report = analyze(input, settings, base ? trace(await readJson(fs, base)) : undefined);
  console.log(
    json
      ? JSON.stringify(preview ? { ...report, preview: true, writes: 0 } : report)
      : display(report, preview),
  );
  return strict && !report.passed ? 1 : 0;
}
