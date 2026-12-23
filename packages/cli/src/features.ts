import { featureSets, moduleSupport, planFeatures, applyFeatures } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runFeatures(parsed: ParsedArguments) {
  const json = booleanOption(parsed, 'json');
  if (booleanOption(parsed, 'list')) {
    assertKnownOptions(parsed, ['list', 'json']);
    if (parsed.positionals.length) throw new Error('Use features --list without a selection.');
    const modules = moduleSupport();
    if (json) console.log(JSON.stringify({ sets: featureSets, modules }));
    else {
      for (const [name, members] of Object.entries(featureSets))
        console.log(name, members.join(', '));
      for (const item of modules)
        console.log(
          item.name,
          Object.entries(item.targets)
            .map(
              ([target, impl]) =>
                target +
                ' ' +
                impl.kind +
                (impl.requires.length ? ' (' + impl.requires.join(', ') + ')' : ''),
            )
            .join(' | '),
        );
    }
    return 0;
  }
  assertKnownOptions(parsed, ['project', 'app', 'ui', 'json', 'dry-run', 'plan-id']);
  const get = (name: string) => stringOption(parsed, name);
  const root = get('project') ?? process.cwd();
  const app = get('app'),
    ui = get('ui'),
    id = get('plan-id');
  if (id !== undefined && booleanOption(parsed, 'dry-run'))
    throw new Error('Choose either --dry-run or --plan-id.');
  const options = { ...(app !== undefined && { app }), ...(ui !== undefined && { ui }) };
  const result =
    id === undefined
      ? await planFeatures(root, parsed.positionals, options)
      : await applyFeatures(root, parsed.positionals, id, options);
  if (json) console.log(JSON.stringify({ ...result, applied: id !== undefined }));
  else {
    console.log(id ? 'Installed' : 'Preview', result.target, result.modules.join(', '));
    for (const item of result.details) {
      console.log(
        item.name,
        item.implementation.kind,
        item.depends.length ? 'requires ' + item.depends.join(', ') : '',
      );
      console.log('  Access', item.permissions.join(', '));
      console.log('  Resources', item.resources.join(', '));
    }
    for (const provider of result.providers) console.log(provider);
    for (const file of result.files)
      console.log(file.status, file.path, file.edited ? '(locally edited)' : '');
    if (result.registration) console.log(result.registration);
    if (result.migration) {
      for (const warning of result.migration.warnings) console.log(warning);
      if (result.migration.sql.length)
        console.log(
          'Review database changes separately in',
          result.migration.directory,
          result.migration.command,
        );
    }
    for (const message of result.blockers) console.log(message);
    if (!id && result.planId)
      console.log('Repeat without --dry-run and add --plan-id ' + result.planId);
  }
  return result.blockers.length ? 1 : 0;
}
