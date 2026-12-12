import {
  inspectBackendSetup,
  applyBackendSetup,
  verifyBackendSetup,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runSetup(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['json', 'apply', 'verify']);
  const [, root = process.cwd(), ...extra] = parsed.positionals;
  const id = stringOption(parsed, 'apply');
  const verify = booleanOption(parsed, 'verify');
  if (extra.length || (verify && id !== undefined))
    throw new Error('Choose one project and either --apply <plan-id> or --verify.');
  const result = verify
    ? await verifyBackendSetup(root)
    : id === undefined
      ? await inspectBackendSetup(root)
      : await applyBackendSetup(root, id);
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(result));
  else if ('verified' in result)
    console.log(result.driver + ' schema verified. Applied migrations: ' + result.applied.length);
  else {
    console.log(
      'Database: ' + result.driver + '\nExisting migrations: ' + result.migrations.length,
    );
    for (const m of result.migrations) console.log(m.id + '\n' + m.sql);
    for (const w of result.warnings) console.log(w);
    console.log(
      result.id ? 'New migration ' + result.id + '\n' + result.sql : 'No new migration required.',
    );
    console.log(
      'From the API directory: ' + result.next + '\nCheck only: srijika backend setup --verify',
    );
  }
  return 0;
}
