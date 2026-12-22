import {
  SrijikaProjectFileSystem,
  loadProjectImpact,
  focusImpact,
  contextText,
  impactMarkdown,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runContext(parsed: ParsedArguments) {
  const get = (name: string) => stringOption(parsed, name);
  const root = get('project') ?? process.cwd();
  const graphMode = booleanOption(parsed, 'graph');
  const format = booleanOption(parsed, 'json')
    ? 'json'
    : (get('format') ?? (graphMode ? 'json' : 'text'));
  if (booleanOption(parsed, 'json') && get('format')) throw new Error('Choose --format or --json.');
  const common = ['project', 'graph', 'format', 'json'];
  if (graphMode) {
    assertKnownOptions(parsed, [...common, 'check']);
    if (parsed.positionals.length || !['json', 'markdown'].includes(format))
      throw new Error('Use context --graph --format json or markdown without a selector.');
    const { graph, root: workspace } = await loadProjectImpact(root);
    const output = format === 'markdown' ? impactMarkdown(graph) : JSON.stringify(graph, null, 2);
    const check = get('check');
    if (check) {
      const fs = await SrijikaProjectFileSystem.open(workspace);
      const current = (await fs.readText(check, 32 * 1024 * 1024)).source.replaceAll('\r\n', '\n');
      if (current !== output + '\n')
        throw new Error('Outdated graph. Regenerate ' + check + ' with the same format.');
    } else console.log(output);
    return 0;
  }
  assertKnownOptions(parsed, [...common, 'rank', 'bytes', 'depth', 'offset', 'limit', 'revision']);
  if (parsed.positionals.length !== 1 || !['json', 'text'].includes(format))
    throw new Error('Use context <selector> [--json] or context --graph.');
  const rank = get('rank') ?? 'relevance';
  if (rank !== 'relevance' && rank !== 'distance')
    throw new Error('Use --rank relevance or distance.');
  const revision = get('revision');
  const page = focusImpact((await loadProjectImpact(root)).graph, parsed.positionals[0]!, {
    rank,
    ...(revision !== undefined ? { revision } : {}),
    ...Object.fromEntries(
      ['bytes', 'offset', 'depth', 'limit'].flatMap((k) =>
        get(k) !== undefined ? [[k, Number(get(k))]] : [],
      ),
    ),
  });
  console.log(format === 'json' ? JSON.stringify(page) : contextText(page));
  return 0;
}
