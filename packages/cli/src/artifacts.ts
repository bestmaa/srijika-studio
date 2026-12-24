import {
  artifactInventory,
  artifactStatus,
  stageArtifacts,
  finishArtifacts,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runArtifacts(parsed: ParsedArguments) {
  const [action, review, ...extra] = parsed.positionals;
  const root = stringOption(parsed, 'project') ?? process.cwd();
  booleanOption(parsed, 'json');
  assertKnownOptions(parsed, [
    'project',
    'json',
    ...(action === 'preview' || action === 'apply' ? ['max-bytes', 'min-age-days'] : []),
  ]);
  if (
    extra.length ||
    (action === 'preview' || action === 'status'
      ? review !== undefined
      : !review || !/^[a-f0-9]{64}$/.test(review))
  )
    throw new Error(
      'Choose artifacts preview, apply <revision>, status, restore <review> or purge <review>.',
    );
  if (action === 'status') {
    console.log(JSON.stringify(await artifactStatus(root)));
    return 0;
  }
  if ((action === 'restore' || action === 'purge') && review) {
    console.log(JSON.stringify(await finishArtifacts(root, action, review)));
    return 0;
  }
  if (action !== 'preview' && action !== 'apply') throw new Error('Unknown artifact action.');
  const max = stringOption(parsed, 'max-bytes');
  const age = stringOption(parsed, 'min-age-days');
  if ([max, age].some((v) => v !== undefined && !/^\d+$/.test(v)))
    throw new Error('Choose nonnegative whole days and bytes.');
  const options = {
    ...(max !== undefined && { maxBytes: Number(max) }),
    ...(age !== undefined && { minAgeDays: Number(age) }),
  };
  if (action === 'apply' && review) {
    console.log(JSON.stringify(await stageArtifacts(root, review, options)));
    return 0;
  }
  const result = await artifactInventory(root, options);
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(result));
  else {
    if (result.lowSpace)
      console.log('Low space. Check the build estimate and minimum free storage.');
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
