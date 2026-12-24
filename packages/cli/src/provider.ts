import { projectProviders } from '@srijika/developer-engine';
import { assertKnownOptions, stringOption, type ParsedArguments } from './arguments.js';
export async function runProvider(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['project', 'apply', 'json']);
  const [name, subject, ...extra] = parsed.positionals;
  const approval = stringOption(parsed, 'apply');
  const host = projectProviders(stringOption(parsed, 'project') ?? process.cwd());
  if (name === 'list' && !subject && !approval) {
    console.log(JSON.stringify(await host.list()));
    return 0;
  }
  if (!name || !subject || extra.length)
    throw new Error('Select provider list or provider <id.operation> <subject>.');
  const input = { name, subject };
  if (approval === undefined) {
    console.log(JSON.stringify(await host.preview(input)));
    return 0;
  }
  const result = await host.run(input, { approval });
  console.log(JSON.stringify(result));
  return result.passed ? 0 : 1;
}
