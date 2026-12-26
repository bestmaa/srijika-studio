import {
  applyArchiveUpgrade,
  applyBundledUpgrade,
  applyModuleRecovery,
  isModule,
  planArchiveUpgrade,
  planBundledUpgrade,
  planModuleRecovery,
  listModuleRecoveries,
  type ArchiveUpgradeOptions,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';

export const upgradeHelp = `
  srijika module upgrade <name|file.sjm> [--project <dir>] [--app api | --sha256 <digest> --bindings <names>] [--to <version>] [--core <version>] [--migrations review|block] [--dry-run | --plan-id <id>] [--json]
  srijika module recover [<recovery-id> [--plan-id <id>]] [--project <dir>] [--json]`;

export async function runModuleRecovery(
  root: string,
  id: string | undefined,
  parsed: ParsedArguments,
) {
  assertKnownOptions(parsed, ['project', 'json', 'plan-id']);
  const planId = stringOption(parsed, 'plan-id');
  if (planId !== undefined && !id)
    throw new Error('Choose a recovery ID before approving recovery.');
  const result =
    id === undefined
      ? { snapshots: await listModuleRecoveries(root) }
      : planId === undefined
        ? await planModuleRecovery(root, id)
        : await applyModuleRecovery(root, id, planId);
  console.log(JSON.stringify(result, null, booleanOption(parsed, 'json') ? 0 : 2));
  return 'blockers' in result && result.blockers.length ? 1 : 0;
}

export async function runModuleUpgrade(
  root: string,
  name: string | undefined,
  parsed: ParsedArguments,
) {
  if (!name) throw new Error('Choose an installed module or a local upgrade archive.');
  const archive = name.endsWith('.sjm');
  const common = ['project', 'json', 'to', 'core', 'migrations', 'dry-run', 'plan-id'];
  assertKnownOptions(parsed, [...common, ...(archive ? ['sha256', 'bindings'] : ['app'])]);
  const id = stringOption(parsed, 'plan-id');
  if (id !== undefined && booleanOption(parsed, 'dry-run'))
    throw new Error('Choose either --dry-run or --plan-id.');
  const core = stringOption(parsed, 'core');
  const migrations = stringOption(parsed, 'migrations');
  if (migrations !== undefined && migrations !== 'review' && migrations !== 'block')
    throw new Error('Choose --migrations review or --migrations block.');
  const to = stringOption(parsed, 'to');
  const policy: Pick<ArchiveUpgradeOptions, 'core' | 'migrations'> = {
    ...(core !== undefined && { core }),
    ...(migrations !== undefined && { migrations }),
  };
  const print = (result: unknown) =>
    console.log(JSON.stringify(result, null, booleanOption(parsed, 'json') ? 0 : 2));
  if (archive) {
    const sha256 = stringOption(parsed, 'sha256');
    const bindings = stringOption(parsed, 'bindings')
      ?.split(',')
      .map((binding) => binding.trim());
    const options = {
      ...policy,
      ...(to !== undefined && { version: to }),
      ...(sha256 !== undefined && { sha256 }),
      ...(bindings !== undefined && { bindings }),
    };
    const plan =
      id === undefined
        ? await planArchiveUpgrade(root, name, options)
        : await applyArchiveUpgrade(root, name, id, options);
    print({ ...plan, applied: id !== undefined });
    return plan.blockers.length ? 1 : 0;
  }
  if (!isModule(name)) throw new Error('Choose one bundled module or a local .sjm archive.');
  if (to !== undefined && (!/^[1-9][0-9]*$/u.test(to) || !Number.isSafeInteger(Number(to))))
    throw new Error('Choose the exact bundled template version as a positive integer.');
  const app = stringOption(parsed, 'app');
  const options = {
    ...policy,
    ...(to !== undefined && { version: Number(to) }),
    ...(app !== undefined && { app }),
  };
  const plan =
    id === undefined
      ? await planBundledUpgrade(root, name, options)
      : await applyBundledUpgrade(root, name, id, options);
  print({ ...plan, applied: id !== undefined });
  return plan.blockers.length ? 1 : 0;
}
