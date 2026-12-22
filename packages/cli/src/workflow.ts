import { resourceWorkflow } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runWorkflow(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['apply', 'verify', 'headless', 'target', 'json']);
  const [, root = process.cwd(), ...rest] = parsed.positionals;
  const apply = stringOption(parsed, 'apply');
  const verify = booleanOption(parsed, 'verify');
  const target = stringOption(parsed, 'target');
  if (rest.length || (verify && apply !== undefined))
    throw new Error('Use backend workflow [directory] [--verify | --apply <planId>].');
  const plan = await resourceWorkflow(
    root,
    { headless: booleanOption(parsed, 'headless'), ...(target !== undefined && { target }) },
    apply,
  );
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify(plan, null, 2));
  else {
    console.log('Workflow ' + plan.planId + ' · ' + plan.directory);
    for (const [resource, ops] of Object.entries(plan.operations))
      console.log(resource + ' · ' + ops.join(', '));
    for (const file of plan.changes) console.log(file.kind + ' · ' + file.path);
    console.log('Database preview only');
    for (const warning of plan.migration.warnings) console.log(warning);
    console.log(plan.migration.sql || 'No pending schema change.');
  }
  return (verify || apply !== undefined) && !plan.current ? 1 : 0;
}
