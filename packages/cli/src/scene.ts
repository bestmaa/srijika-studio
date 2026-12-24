import { loadScene, sceneSchema } from '@srijika/developer-engine';
import { assertKnownOptions, stringOption, type ParsedArguments } from './arguments.js';

export async function runScene(parsed: ParsedArguments) {
  const [action, ...extra] = parsed.positionals;
  if (extra.length) throw new Error('Choose one scene action.');
  if (action === 'schema') {
    assertKnownOptions(parsed, ['json']);
    console.log(JSON.stringify(sceneSchema));
    return 0;
  }
  const root = stringOption(parsed, 'project') ?? process.cwd();
  if (action !== 'inspect') throw new Error('Choose scene inspect or scene schema.');
  assertKnownOptions(parsed, ['project', 'json']);
  const result = await loadScene(root);
  console.log(JSON.stringify(result));
  return result.issues.length ? 1 : 0;
}
