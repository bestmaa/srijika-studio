import { join } from 'node:path';
import {
  SrijikaProjectFileSystem,
  discloseGraph,
  disclosurePolicy,
  loadProjectImpact,
  type ImpactCacheOptions,
  type ImpactCacheStats,
  readContextPage,
  readContextLayer,
  readContextPath,
  type ContextRequest,
  type ContextSession,
  resolveContextSelection,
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
import { shouldRecordUsage } from './usage-preference.js';

async function loadContextGraph(root: string, options: ImpactCacheOptions) {
  try {
    return await loadProjectImpact(root, undefined, options);
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT' &&
      'path' in error &&
      (error.path === join(root, 'src') || error.path === join(root, 'src/features'))
    )
      throw new Error(
        'The API has no src/features directory. Check --project or choose another marked app with --app. For a source-only backend, use srijika task <file> --target <language>.',
        { cause: error },
      );
    throw error;
  }
}

export async function runContext(parsed: ParsedArguments) {
  const start = performance.now();
  const showStats = booleanOption(parsed, 'stats');
  let observed: ImpactCacheStats | undefined;
  const get = (name: string) => stringOption(parsed, name);
  const { root, kind } = await resolveContextSelection(get('project') ?? process.cwd(), get('app'));
  const record = await shouldRecordUsage(parsed, root);
  const graphMode = booleanOption(parsed, 'graph');
  const compact = booleanOption(parsed, 'compact');
  const compactV2 = booleanOption(parsed, 'compact-v2');
  const evidence = booleanOption(parsed, 'evidence');
  const quality = booleanOption(parsed, 'quality');
  const expand = get('expand');
  const layer = get('layer');
  const estimate = booleanOption(parsed, 'estimate');
  const deepDepth = get('deep-depth');
  if (layer === undefined && (estimate || deepDepth !== undefined))
    throw new Error('Choose a layer first.');
  if (
    layer !== undefined &&
    (!/^[1-4]$/.test(layer) ||
      get('session') !== undefined ||
      get('ack') !== undefined ||
      get('cache') === 'clear')
  )
    throw new Error('Use layer 1–4 without session, ack or cache clearing.');
  const delta = get('delta');
  const session = get('session');
  const ack = get('ack');
  const budget = get('budget');
  if (
    budget !== undefined &&
    budget !== 'small' &&
    budget !== 'medium' &&
    budget !== 'large' &&
    budget !== 'auto'
  )
    throw new Error('Use --budget small, medium, large or auto.');
  const jsonOnly =
    layer !== undefined ||
    get('tokens') !== undefined ||
    budget !== undefined ||
    compact ||
    compactV2 ||
    evidence ||
    quality ||
    expand !== undefined ||
    delta !== undefined ||
    session !== undefined;
  const format = booleanOption(parsed, 'json')
    ? 'json'
    : (get('format') ?? (graphMode || jsonOnly ? 'json' : 'text'));
  if (booleanOption(parsed, 'json') && get('format')) throw new Error('Choose --format or --json.');
  const common = [
    'project',
    'app',
    'graph',
    'format',
    'json',
    'cache',
    'stats',
    'record',
    'no-record',
  ];
  const cache = get('cache') ?? 'memory';
  if (!['memory', 'disk', 'off', 'clear'].includes(cache))
    throw new Error('Use --cache memory, disk, off or clear.');
  if (delta !== undefined && (cache === 'off' || cache === 'clear'))
    throw new Error('Remove --delta when using --cache off or --cache clear.');
  const options: ImpactCacheOptions & { sourcePackage?: boolean } = {
    ...(kind === 'package' && { sourcePackage: true }),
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
    const { graph: raw, root: workspace } = await loadContextGraph(root, options);
    const { graph } = discloseGraph(raw, await disclosurePolicy(workspace));
    const output = format === 'markdown' ? impactMarkdown(graph) : JSON.stringify(graph, null, 2);
    const check = get('check');
    if (check) {
      const fs = await SrijikaProjectFileSystem.open(workspace);
      const current = (await fs.readText(check, 32 * 1024 * 1024)).source.replaceAll('\r\n', '\n');
      if (current !== output + '\n')
        throw new Error('Outdated graph. Regenerate ' + check + ' with the same format.');
    } else {
      if (record)
        await captureContextUsage(
          workspace,
          output,
          performance.now() - start,
          observed,
          'graph',
          record,
        );
      console.log(output);
    }
    return 0;
  }
  assertKnownOptions(parsed, [
    ...common,
    'tokens',
    'compact',
    'compact-v2',
    'budget',
    'delta',
    'session',
    'ack',
    'evidence',
    'quality',
    'expand',
    'layer',
    'estimate',
    'deep-depth',
    'rank',
    'bytes',
    'depth',
    'offset',
    'limit',
    'revision',
  ]);
  if (parsed.positionals.length !== 1 || !['json', 'text'].includes(format))
    throw new Error('Use context <selector> [--json] or context --graph.');
  if (jsonOnly && format !== 'json')
    throw new Error(
      'Use JSON for --session, --tokens, --budget, --compact, --compact-v2, --delta, --quality, --expand or --evidence.',
    );
  const rank = get('rank') ?? 'relevance';
  if (rank !== 'relevance' && rank !== 'distance')
    throw new Error('Use --rank relevance or distance.');
  const revision = get('revision');
  const { graph, root: workspace } = await loadContextGraph(root, options);
  const request: ContextRequest = {
    quality,
    compact,
    compactV2,
    evidence,
    ...(delta !== undefined && { delta }),
    ...(budget !== undefined && { budget }),
    rank,
    ...(revision !== undefined ? { revision } : {}),
    ...Object.fromEntries(
      ['tokens', 'bytes', 'offset', 'depth', 'limit'].flatMap((k) =>
        get(k) !== undefined ? [[k, Number(get(k))]] : [],
      ),
    ),
  };
  const storage: ContextSession = {
    session,
    ack,
    cache: get('cache') === undefined ? 'disk' : options.cache,
    scope: ['cli', get('app'), kind],
  };
  const selector = parsed.positionals[0]!;
  if (layer !== undefined) {
    const response = await readContextLayer(workspace, graph, selector, {
      ...request,
      layer: Number(layer),
      estimate,
      ...(deepDepth !== undefined && { deepDepth: Number(deepDepth) }),
      ...(expand !== undefined && { expand }),
    });
    const output = JSON.stringify(response);
    if (record)
      await captureContextUsage(
        workspace,
        output,
        performance.now() - start,
        observed,
        'context',
        record,
      );
    console.log(output);
    return 0;
  }
  const page =
    expand !== undefined
      ? await readContextPath(workspace, graph, selector, expand, request, storage)
      : await readContextPage(workspace, graph, selector, request, storage);
  const output =
    format === 'json' || 'session' in page || 'compact' in page || 'hops' in page
      ? JSON.stringify(page)
      : contextText(page);
  if (record)
    await captureContextUsage(
      workspace,
      output,
      performance.now() - start,
      observed,
      'context',
      record,
    );
  console.log(output);
  return 0;
}
