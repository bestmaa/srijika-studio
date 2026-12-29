import {
  browserManifest,
  browserProfile,
  inspectBrowser,
  readGameManifest,
  solveGameManifest,
  reviewLevelBatch,
  generateGameLevels,
  SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';

function number(parsed: ParsedArguments, key: string, fallback: number) {
  const value = stringOption(parsed, key);
  if (value === undefined) return fallback;
  if (!/^[1-9][0-9]{0,5}$/u.test(value))
    throw new Error('Use a positive integer for --' + key + '.');
  return Number(value);
}

async function generate(parsed: ParsedArguments, prefix: string, root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  if ((await browserProfile(fs)).gridVersion !== 2)
    throw new Error(
      'Generation needs grid-v2. Use add level without extra options for legacy grids.',
    );
  const game = readGameManifest((await fs.readText(browserManifest, 262144)).source);
  const difficulty = stringOption(parsed, 'difficulty') ?? 'normal';
  if (difficulty !== 'easy' && difficulty !== 'normal' && difficulty !== 'hard')
    throw new Error('Choose easy, normal or hard.');
  return generateGameLevels(
    {
      seed: stringOption(parsed, 'seed') ?? prefix,
      prefix,
      width: number(parsed, 'width', 7),
      height: number(parsed, 'height', 5),
      count: number(parsed, 'count', 1),
      difficulty,
    },
    game.levels,
  );
}

export async function runGame(parsed: ParsedArguments) {
  const [action, id, ...extra] = parsed.positionals;
  const common = ['project', 'json'];
  const json = booleanOption(parsed, 'json');
  const root = stringOption(parsed, 'project') ?? process.cwd();
  if (action === 'check' && !id) {
    assertKnownOptions(parsed, [...common, 'algorithm', 'max-states']);
    const algorithm = stringOption(parsed, 'algorithm') ?? 'astar';
    if (algorithm !== 'astar' && algorithm !== 'bfs') throw new Error('Choose bfs or astar.');
    const fs = await SrijikaProjectFileSystem.open(root);
    const config = await browserProfile(fs);
    if (!config.grid) throw new Error('Select a browser project with a level manifest.');
    const checked = await inspectBrowser(fs, config);
    if (checked.diagnostics.length)
      throw new Error('Resolve the project check first: ' + checked.diagnostics[0]!.message);
    const game = readGameManifest((await fs.readText(browserManifest, 262144)).source);
    const result = solveGameManifest(game, {
      algorithm,
      maxStates: number(parsed, 'max-states', 100000),
    });
    if (json) console.log(JSON.stringify(result));
    else
      for (const level of result.levels)
        console.log(
          level.id +
            ' · ' +
            level.status +
            ' · ' +
            level.moves.length +
            ' moves · ' +
            level.visited +
            ' states',
        );
    return result.ok ? 0 : 1;
  }
  const undo = action === 'undo';
  if (
    extra.length ||
    (undo ? id !== undefined : !id || (action !== 'generate' && action !== 'level'))
  )
    throw new Error('Choose game check, game generate <id> or game undo.');
  assertKnownOptions(parsed, [
    ...common,
    'dry-run',
    'apply',
    ...(undo ? [] : ['seed', 'count', 'width', 'height', 'difficulty', 'layout-only']),
  ]);
  const apply = stringOption(parsed, 'apply');
  if (booleanOption(parsed, 'dry-run') && apply)
    throw new Error('Review and apply in separate commands.');
  const batch = await reviewLevelBatch(
    root,
    undo
      ? { undo: true }
      : {
          levels: await generate(parsed, id!, root),
          layoutOnly: booleanOption(parsed, 'layout-only'),
        },
    apply,
  );
  if (json) console.log(JSON.stringify(batch));
  else {
    console.log(
      (batch.applied ? 'Applied ' : 'Preview ') +
        batch.operation +
        ' · ' +
        batch.levels.length +
        ' level(s) · ' +
        batch.files.length +
        ' file(s)',
    );
    for (const file of batch.files) console.log(file.status + ' ' + file.path);
    if (!batch.applied)
      console.log('Review the listed files and repeat with --apply ' + batch.planId);
  }
  return 0;
}
