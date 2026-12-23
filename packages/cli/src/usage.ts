import type { ImpactCacheStats } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { saveUsage, readUsage, taskName } from './usage-store.js';
import { usageSummary } from './usage-summary.js';
import { usageHtml, usageText } from './usage-report.js';

export async function captureContextUsage(
  root: string,
  output: string,
  elapsedMs: number,
  stats?: ImpactCacheStats,
  task: 'context' | 'graph' = 'context',
) {
  await saveUsage(root, {
    task,
    at: Date.now(),
    elapsedMs: Math.round(elapsedMs),
    bytes: Buffer.byteLength(output, 'utf8'),
    parsed: stats?.parsed ?? null,
    reused: stats?.reused ?? null,
    input: null,
    cached: null,
    output: null,
  });
}

export async function runUsage(parsed: ParsedArguments) {
  const [action = 'show', ...rest] = parsed.positionals;
  if (!['show', 'record', 'clear'].includes(action) || rest.length)
    throw new Error('Use usage show, usage record or usage clear.');
  const common = ['project', 'json'];
  const get = (name: string) => stringOption(parsed, name);
  const count = (name: string, rate = false) => {
    const value = get(name);
    if (value === undefined) return null;
    if (
      !(rate ? /^\d+(?:\.\d{1,8})?$/ : /^\d+$/).test(value) ||
      Number(value) > (rate ? 1000000 : 100000000000)
    )
      throw new Error('Invalid numeric value for --' + name + '.');
    return Number(value);
  };
  const root = get('project') ?? process.cwd();
  const json = booleanOption(parsed, 'json');
  if (action === 'clear') {
    assertKnownOptions(parsed, common);
    await readUsage(root, true);
    console.log(json ? JSON.stringify({ cleared: true }) : 'Project usage history cleared.');
    return 0;
  }
  const task = get('task');
  const selected = task === undefined ? undefined : taskName(task);
  if (action === 'record') {
    assertKnownOptions(parsed, [
      ...common,
      'task',
      'input',
      'output',
      'cached',
      'bytes',
      'elapsed-ms',
    ]);
    if (!selected) throw new Error('Set --task for the measured usage.');
    const input = count('input'),
      output = count('output'),
      cached = count('cached');
    if (input === null && output === null && cached === null)
      throw new Error('Provide at least one measured token count.');
    const row = {
      task: selected,
      at: Date.now(),
      elapsedMs: count('elapsed-ms'),
      bytes: count('bytes'),
      input,
      output,
      cached,
      parsed: null,
      reused: null,
    };
    await saveUsage(root, row);
    console.log(json ? JSON.stringify(row) : 'Recorded measured usage for ' + selected + '.');
    return 0;
  }
  assertKnownOptions(parsed, [
    ...common,
    'task',
    'format',
    'input-rate',
    'cached-rate',
    'output-rate',
  ]);
  if (json && get('format')) throw new Error('Use --json or --format.');
  const format = json ? 'json' : (get('format') ?? 'text');
  if (!['json', 'text', 'html'].includes(format))
    throw new Error('Use --format text, json or html.');
  const rows = await readUsage(root);
  const report = usageSummary(selected ? rows.filter((row) => row.task === selected) : rows, {
    input: count('input-rate', true),
    cached: count('cached-rate', true),
    output: count('output-rate', true),
  });
  console.log(
    format === 'json'
      ? JSON.stringify(report)
      : format === 'html'
        ? usageHtml(report)
        : usageText(report),
  );
  return 0;
}
