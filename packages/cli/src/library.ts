import { libraryContext, libraryGraph, libraryImpact } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { runLibraryTypes } from './library-types.js';

export async function runLibrary(parsed: ParsedArguments) {
  const [action, directory = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length || !action || !['graph', 'impact', 'context', 'types'].includes(action))
    throw new Error('Use library graph, impact, context or types with one optional directory.');
  const json = booleanOption(parsed, 'json');
  if (action === 'types') {
    assertKnownOptions(parsed, ['json']);
    return runLibraryTypes(directory, json);
  }
  assertKnownOptions(
    parsed,
    action === 'context' ? ['package', 'json', 'tokens'] : ['package', 'json'],
  );
  const selector = stringOption(parsed, 'package');
  if (action !== 'graph' && !selector)
    throw new Error('Choose --package <name> or an exact package subpath.');
  const cap = stringOption(parsed, 'tokens');
  if (cap !== undefined && (!/^\d+$/u.test(cap) || Number(cap) < 1 || Number(cap) > 24000))
    throw new Error('Use --tokens 1–24000.');
  const graph = await libraryGraph(directory, selector);
  if (action === 'context') {
    // JSON stays compact even without --json to preserve the measured budget.
    console.log(JSON.stringify(libraryContext(graph, cap === undefined ? undefined : Number(cap))));
  } else if (action === 'impact') {
    const report = libraryImpact(graph);
    if (json) console.log(JSON.stringify(report));
    else {
      console.log('Potential impact of ' + report.selector + ' · types not checked');
      console.log('Direct imports: ' + (report.direct.join(', ') || 'none found'));
      console.log(
        'Downstream: ' + (report.downstream.map((item) => item.file).join(', ') || 'none found'),
      );
      console.log('Owners: ' + (report.owners.join(', ') || 'none found'));
      console.log('Tests: ' + (report.tests.join(', ') || 'none found'));
    }
  } else if (json) console.log(JSON.stringify(graph));
  else {
    console.log(graph.references.length + ' library bindings');
    for (const ref of graph.references)
      console.log(
        ref.module +
          ' · ' +
          (ref.typeOnly ? 'type ' : '') +
          ref.exportName +
          ' → ' +
          ref.file +
          ':' +
          ref.line +
          ':' +
          ref.column +
          (ref.owner ? ' · ' + ref.owner : ''),
      );
    for (const edge of graph.edges)
      console.log(edge.dependency + ' → ' + edge.file + ':' + edge.line);
  }
  if (!json && action !== 'context' && Object.values(graph.gaps).some(Boolean))
    console.log('Scan gaps: ' + JSON.stringify(graph.gaps));
  return 0;
}
