import {
  loadScene,
  sceneSchema,
  validateMaterials,
  materialSchema,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  stringOption,
  booleanOption,
  type ParsedArguments,
} from './arguments.js';

export async function runScene(parsed: ParsedArguments) {
  const [action, ...extra] = parsed.positionals;
  if (extra.length) throw new Error('Choose one scene action.');
  if (action === 'schema' || action === 'material-schema') {
    assertKnownOptions(parsed, ['json']);
    console.log(JSON.stringify(action === 'schema' ? sceneSchema : materialSchema));
    return 0;
  }
  const root = stringOption(parsed, 'project') ?? process.cwd();
  if (action === 'materials') {
    assertKnownOptions(parsed, ['project', 'json', 'suggestions']);
    const result = await validateMaterials(root, {
      suggestions: booleanOption(parsed, 'suggestions'),
    });
    console.log(JSON.stringify(result));
    return result.passed ? 0 : 1;
  }
  if (action !== 'inspect')
    throw new Error('Choose scene inspect, schema, materials or material-schema.');
  assertKnownOptions(parsed, ['project', 'json']);
  const result = await loadScene(root);
  console.log(JSON.stringify(result));
  return result.issues.length ? 1 : 0;
}
