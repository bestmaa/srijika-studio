import {
  SrijikaProjectFileSystem,
  loadProjectImpact,
  type ImpactCacheOptions,
  type ImpactCacheStats,
  focusView,
  contextText,
  impactMarkdown,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { captureContextUsage } from './usage.js';

export async function runContext(parsed: ParsedArguments) {
  const start = performance.now();
  const record = booleanOption(parsed, 'record');
  const showStats = booleanOption(parsed, 'stats');
  let observed: ImpactCacheStats | undefined;
  const get = (name: string) => stringOption(parsed, name);
  const root = get('project') ?? process.cwd();
  const graphMode = booleanOption(parsed, 'graph');
  const compact = booleanOption(parsed, 'compact');
  const budgeted = get('tokens') !== undefined;
  const format = booleanOption(parsed, 'json')
    ? 'json'
    : (get('format') ?? (graphMode || compact || budgeted ? 'json' : 'text'));
  if (booleanOption(parsed, 'json') && get('format')) throw new Error('Choose --format or --json.');
  const common = ['project', 'graph', 'format', 'json', 'cache', 'stats', 'record'];
  const cache = get('cache') ?? 'memory';
  if (!['memory', 'disk', 'off', 'clear'].includes(cache))
    throw new Error('Use --cache memory, disk, off or clear.');
  const options: ImpactCacheOptions = {
    cache: cache as NonNullable<ImpactCacheOptions['cache']>,
    onStats: (stats) => {
      observed = stats;
      if (showStats) console.error(JSON.stringify(stats));
    },
  };
  if (graphMode) {
    assertKnownOptions(parsed, [...common, 'check']);
    if (parsed.positionals.length || !['json', 'markdown'].includes(format))
      throw new Error('Use context --graph --format json or markdown without a selector.');
    const { graph, root: workspace } = await loadProjectImpact(root, undefined, options);
    const output = format === 'markdown' ? impactMarkdown(graph) : JSON.stringify(graph, null, 2);
    const check = get('check');
    if (check) {
      const fs = await SrijikaProjectFileSystem.open(workspace);
      const current = (await fs.readText(check, 32 * 1024 * 1024)).source.replaceAll('\r\n', '\n');
      if (current !== output + '\n')
        throw new Error('Outdated graph. Regenerate ' + check + ' with the same format.');
    } else {
      if (record)
        await captureContextUsage(workspace, output, performance.now() - start, observed, 'graph');
      console.log(output);
    }
    return 0;
  }
  assertKnownOptions(parsed, [
    ...common,
    'tokens',
    'compact',
    'rank',
    'bytes',
    'depth',
    'offset',
    'limit',
    'revision',
  ]);
  if (parsed.positionals.length !== 1 || !['json', 'text'].includes(format))
    throw new Error('Use context <selector> [--json] or context --graph.');
  if ((budgeted || compact) && format !== 'json')
    throw new Error('Use JSON for --tokens or --compact.');
  const rank = get('rank') ?? 'relevance';
  if (rank !== 'relevance' && rank !== 'distance')
    throw new Error('Use --rank relevance or distance.');
  const revision = get('revision');
  const { graph, root: workspace } = await loadProjectImpact(root, undefined, options);
  const page = focusView(graph, parsed.positionals[0]!, {
    compact,
    rank,
    ...(revision !== undefined ? { revision } : {}),
    ...Object.fromEntries(
      ['tokens', 'bytes', 'offset', 'depth', 'limit'].flatMap((k) =>
        get(k) !== undefined ? [[k, Number(get(k))]] : [],
      ),
    ),
  });
  const output = format === 'json' || 'compact' in page ? JSON.stringify(page) : contextText(page);
  if (record) await captureContextUsage(workspace, output, performance.now() - start, observed);
  console.log(output);
  return 0;
}
