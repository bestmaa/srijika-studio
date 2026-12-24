import { compareWorkspaces } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWorkspaceCompare(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['json', 'revision', 'limit', 'offset']);
  const [, before, after, ...extra] = parsed.positionals;
  if (!before || !after || extra.length)
    throw new Error('Use workspace compare <before-directory> <after-directory>.');
  const revision = stringOption(parsed, 'revision');
  const report = await compareWorkspaces(before, after, {
    limit: Number(stringOption(parsed, 'limit') ?? 40),
    offset: Number(stringOption(parsed, 'offset') ?? 0),
    ...(revision && { revision }),
  });
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(report));
  else {
    console.log('Workspace comparison ' + report.revision);
    for (const item of report.items) {
      console.log(
        item.severity +
          ' · ' +
          item.subject +
          ' · ' +
          item.reason +
          ' (' +
          item.side +
          ' ' +
          item.location.file +
          ':' +
          item.location.line +
          ')',
      );
      console.log(
        '  ' +
          item.reachability +
          ' ' +
          item.callers.join(', ') +
          (item.callersTruncated ? ' …' : ''),
      );
    }
    console.log(
      Object.entries(report.totals)
        .map(([kind, n]) => n + ' ' + kind)
        .join(', '),
    );
    if (report.requiresFullVerification)
      console.log('Incomplete reachability. Verify the complete workspace.');
    if (report.nextOffset !== null)
      console.log('Continue with --offset ' + report.nextOffset + ' --revision ' + report.revision);
  }
  return 0;
}
