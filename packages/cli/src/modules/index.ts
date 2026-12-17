import { moduleSupport, planModules, applyModules } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';
export { isModule } from '@srijika/developer-engine';

export async function runModules(parsed: ParsedArguments): Promise<number> {
  if (booleanOption(parsed, 'list')) {
    assertKnownOptions(parsed, ['list', 'json']);
    if (parsed.positionals.length) throw new Error('Use add --list without a module name.');
    const modules = moduleSupport();
    if (booleanOption(parsed, 'json')) console.log(JSON.stringify({ modules }));
    else
      for (const { name, version, targets } of modules) {
        const summary = Object.entries(targets).map(
          ([target, cap]) =>
            target +
            ' ' +
            cap.kind +
            (cap.kind !== 'builtin' && cap.requires.length
              ? ' (' + cap.requires.join(', ') + ')'
              : ''),
        );
        console.log(name + ' v' + version + '  ' + summary.join(' | '));
      }
    return 0;
  }
  assertKnownOptions(parsed, ['app', 'project', 'ui', 'dry-run', 'plan-id', 'json']);
  const [name, ...extra] = parsed.positionals;
  if (!name || extra.length) throw new Error('Choose one module and use --project for its target.');
  const root = stringOption(parsed, 'project') ?? process.cwd();
  const app = stringOption(parsed, 'app');
  const ui = stringOption(parsed, 'ui');
  const options = { ...(app !== undefined && { app }), ...(ui !== undefined && { ui }) };
  const id = stringOption(parsed, 'plan-id');
  if (id && booleanOption(parsed, 'dry-run')) throw new Error('Choose --dry-run or --plan-id.');
  const plan = id
    ? await applyModules(root, name, id, options)
    : await planModules(root, name, options);
  const blocked = plan.files.some((f) => f.status === 'conflict');
  if (booleanOption(parsed, 'json')) console.log(JSON.stringify({ ...plan, applied: !!id }));
  else {
    console.log(
      id ? 'Installed modules' : 'Preview only. No changes written.',
      plan.modules.join(', '),
    );
    console.log('Target', plan.target);
    for (const f of plan.files) console.log(f.status, f.path, f.edited ? '(locally edited)' : '');
    if (plan.registration) console.log(plan.registration);
    for (const warning of plan.migration.warnings) console.log(warning);
    if (!id && !blocked)
      console.log('Repeat this command without --dry-run and add --plan-id ' + plan.planId);
    if (blocked) console.log('Resolve collisions and local changes before applying.');
    if (plan.migration.sql.length)
      console.log(
        'Review database changes separately. From ' +
          plan.migration.directory +
          ' run ' +
          plan.migration.command,
      );
  }
  return blocked ? 1 : 0;
}
