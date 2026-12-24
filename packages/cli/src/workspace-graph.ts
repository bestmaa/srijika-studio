import { loadWorkspaceGraph, workspaceGraphPage } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWorkspaceGraph(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['node', 'offset', 'limit', 'revision', 'json']);
  const [, root, ...extra] = parsed.positionals;
  if (extra.length) throw new Error('workspace graph accepts at most one workspace root.');
  const graph = await loadWorkspaceGraph(root ?? process.cwd());
  const page = workspaceGraphPage(graph, {
    node: stringOption(parsed, 'node'),
    offset: Number(stringOption(parsed, 'offset') ?? 0),
    limit: Number(stringOption(parsed, 'limit') ?? 50),
    revision: stringOption(parsed, 'revision'),
  });
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(page));
  else {
    console.log(page.revision + ' · ' + page.nodeCount + ' nodes · ' + page.edgeCount + ' edges');
    if (page.requiresFullVerification) console.log('Incomplete graph. Run full verification.');
    for (const item of page.items) {
      const { file, line, column } = item.location;
      const text =
        'id' in item
          ? item.id + ' ' + item.label
          : item.from + ' → ' + item.to + ' (' + item.certainty + ') ' + item.reason;
      console.log(text + ' · ' + file + ':' + line + ':' + column);
    }
    if (page.nextOffset !== null)
      console.log('Continue with --offset ' + page.nextOffset + ' --revision ' + page.revision);
  }
  return 0;
}
