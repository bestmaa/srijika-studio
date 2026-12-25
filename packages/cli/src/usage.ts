import { usagePreference, type ImpactCacheStats } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { saveUsage, readUsage, taskName } from './usage-store.js';
import { usageSummary } from './usage-summary.js';
import { usageHtml, usageText } from './usage-report.js';
import { workspaceUsage } from './usage-workspace.js';

export async function captureContextUsage(
  root: string,
  output: string,
  elapsedMs: number,
  stats?: ImpactCacheStats,
  task: 'context' | 'graph' = 'context',
  recording: boolean | 'auto' = true,
) {
  try {
    await saveUsage(
      root,
      {
        task,
        at: Date.now(),
        elapsedMs: Math.round(elapsedMs),
        bytes: Buffer.byteLength(output, 'utf8'),
        parsed: stats?.parsed ?? null,
        reused: stats?.reused ?? null,
        input: null,
        cached: null,
        output: null,
      },
      recording === 'auto',
    );
  } catch (error) {
    if (recording !== 'auto') throw error;
    console.warn('Automatic usage recording unavailable. Check local storage with usage status.');
  }
}

export async function runUsage(parsed: ParsedArguments) {
  const [action = 'show', ...rest] = parsed.positionals;
  if (!['show', 'record', 'clear', 'enable', 'disable', 'status'].includes(action) || rest.length)
    throw new Error('Use usage show, record, clear, enable, disable or status.');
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
  if (['enable', 'disable', 'status'].includes(action)) {
    assertKnownOptions(parsed, common);
    const enabled = await usagePreference(
      root,
      action === 'status' ? undefined : action === 'enable',
    );
    const data = { enabled, localOnly: true, commands: ['context', 'context --graph'] };
    console.log(
      json
        ? JSON.stringify(data)
        : 'Local context usage recording is ' + (enabled ? 'enabled.' : 'disabled.'),
    );
    return 0;
  }
  if (action === 'clear') {
    assertKnownOptions(parsed, common);
    await readUsage(root, true);
    console.log(json ? JSON.stringify({ cleared: true }) : 'Project usage history cleared.');
    return 0;
  }
  const task = get('task');
  const selected = task === undefined ? undefined : taskName(task);
  const labels = ['feature', 'provider', 'model'] as const;
  const dimensions = labels.flatMap((key) => {
    const value = get(key);
    if (value === undefined) return [];
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value))
      throw new Error('Use a short label for --' + key + '.');
    return [{ key, value }];
  });
  if (action === 'record') {
    assertKnownOptions(parsed, [
      ...common,
      'task',
      'input',
      'output',
      'cached',
      'bytes',
      'elapsed-ms',
      'reasoning',
      'cost-usd',
      ...labels,
    ]);
    if (!selected) throw new Error('Set --task for the measured usage.');
    const input = count('input'),
      output = count('output'),
      cached = count('cached');
    if (input === null && output === null && cached === null)
      throw new Error('Provide at least one measured token count.');
    const reasoning = count('reasoning');
    const reportedUSD = count('cost-usd', true);
    const row = {
      ...Object.fromEntries(dimensions.map(({ key, value }) => [key, value])),
      ...(reasoning !== null && { reasoning }),
      ...(reportedUSD !== null && { reportedUSD }),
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
    'scope',
    'app',
    ...labels,
    'input-rate',
    'cached-rate',
    'output-rate',
  ]);
  if (json && get('format')) throw new Error('Use --json or --format.');
  const format = json ? 'json' : (get('format') ?? 'text');
  if (!['json', 'text', 'html'].includes(format))
    throw new Error('Use --format text, json or html.');
  const scope = get('scope') ?? 'project';
  if (scope !== 'project' && scope !== 'workspace')
    throw new Error('Use --scope project or workspace.');
  if (get('app') && scope !== 'workspace') throw new Error('Use --app with --scope workspace.');
  const rows =
    scope === 'workspace' ? await workspaceUsage(root, get('app')) : await readUsage(root);
  const matching = rows.filter(
    (row) =>
      (!selected || row.task === selected) &&
      dimensions.every(({ key, value }) => row[key] === value),
  );
  const report = usageSummary(matching, {
    input: count('input-rate', true),
    cached: count('cached-rate', true),
    output: count('output-rate', true),
  });
  console.log(
    format === 'json'
      ? JSON.stringify(report)
      : format === 'html'
        ? usageHtml(report, scope)
        : usageText(report),
  );
  return 0;
}
