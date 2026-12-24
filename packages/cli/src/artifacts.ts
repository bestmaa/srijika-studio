import { artifactInventory } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runArtifacts(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['project', 'json', 'max-bytes', 'min-age-days']);
  const [action, ...extra] = parsed.positionals;
  if (action !== 'preview' || extra.length) throw new Error('Use artifacts preview.');
  const max = stringOption(parsed, 'max-bytes');
  const age = stringOption(parsed, 'min-age-days');
  const result = await artifactInventory(stringOption(parsed, 'project') ?? process.cwd(), {
    ...(max !== undefined && { maxBytes: Number(max) }),
    ...(age !== undefined && { minAgeDays: Number(age) }),
  });
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(result));
  else {
    console.log('Read-only artifact preview ' + result.revision);
    console.log(
      result.bytes + ' owned bytes, ' + (result.allocatedBytes ?? 'unknown') + ' allocated bytes',
    );
    if (result.maxBytes !== null)
      console.log(result.overBudgetBytes + ' bytes above budget of ' + result.maxBytes);
    for (const row of result.owned) {
      console.log(
        (result.selected.includes(row.directory) ? 'Preview' : 'Keep') +
          ' · ' +
          row.directory +
          ' · ' +
          row.bytes +
          ' bytes · ' +
          row.ageDays +
          ' days',
      );
      for (const file of row.files) console.log('  ' + file.name + ' · ' + file.bytes + ' bytes');
    }
    for (const row of result.protected) console.log('Protected · ' + row.path + ' · ' + row.reason);
    for (const row of result.duplicates)
      console.log('Identical content · ' + row.path + ' · ' + row.first);
    console.log(
      result.plannedBytes +
        ' logical bytes selected, ' +
        (result.reclaimableBytes ?? 'unknown') +
        ' estimated reclaimable bytes',
    );
  }
  return 0;
}
