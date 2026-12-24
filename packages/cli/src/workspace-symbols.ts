import { readWorkspaceSymbols } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWorkspaceSymbols(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['node', 'offset', 'limit', 'bytes', 'revision', 'evidence', 'json']);
  const [, root, ...extra] = parsed.positionals;
  const node = stringOption(parsed, 'node');
  if (extra.length || !node)
    throw new Error('Use workspace symbols [root] --node <app::file/path#name>.');
  const json = booleanOption(parsed, 'json');
  const evidence = booleanOption(parsed, 'evidence');
  if (evidence && !json) throw new Error('Use --json with --evidence.');
  const page = await readWorkspaceSymbols(root ?? process.cwd(), node, {
    offset: Number(stringOption(parsed, 'offset') ?? 0),
    limit: Number(stringOption(parsed, 'limit') ?? 30),
    bytes: Number(stringOption(parsed, 'bytes') ?? 8192),
    revision: stringOption(parsed, 'revision'),
    evidence,
  });
  if (json) console.log(JSON.stringify(page));
  else {
    console.log(page.revision + ' · ' + page.total + ' matches');
    if (page.requiresFullVerification)
      console.log('Run full verification. ' + page.warnings.join(', '));
    for (const item of page.items) {
      const { file, line, column } = item.location;
      console.log(
        item.role +
          ' · ' +
          (item.selector ?? item.fileId) +
          ' · ' +
          file +
          ':' +
          line +
          ':' +
          column,
      );
    }
    if (page.nextOffset !== null)
      console.log('Continue with --offset ' + page.nextOffset + ' --revision ' + page.revision);
  }
  return 0;
}
