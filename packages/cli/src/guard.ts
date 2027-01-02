import {
  initGuard,
  resolveGuardPolicy,
  inspectGuardPack,
  guardFeedback,
  finishGuard,
  rememberGuardDecision,
  readGuardMemory,
  wireGuardBuild,
  type GuardOptions,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';
import { watchGuard } from './guard-watch.js';
import { planGuard, verifyGuard } from './guard-verify.js';

export const guardHelp = `  srijika guard init --mode off|observe|balanced|strict [--project dir]
  srijika guard inspect <policy.json> [--sha256 digest] [--project dir] [--json]
  srijika guard policy|memory [--project dir] [--json]
  srijika guard remember --note text [--project dir]
  srijika guard check|plan|verify [--changed file,file] [--owner name] [--strict] [--project dir] [--json]
    verify requires --apply planId after reviewing the same plan
  srijika guard watch [--project dir] [--owner name] [--strict] [--json]
  srijika guard finish [--strict] [--owner name] [--project dir] [--json]
  srijika guard wire --manager npm|pnpm [--apply planId] [--project dir] [--json]`;

export async function runGuard(parsed: ParsedArguments) {
  const [action, file, ...extra] = parsed.positionals;
  if (extra.length || !action || (action === 'inspect' ? !file : file !== undefined))
    throw new Error(guardHelp);
  const get = (key: string) => stringOption(parsed, key);
  const requireValue = (key: string) => {
    const v = get(key);
    if (!v) throw new Error('Provide --' + key + '.');
    return v;
  };
  const root = get('project') ?? process.cwd();
  const json = booleanOption(parsed, 'json');
  const allow = (...keys: string[]) => assertKnownOptions(parsed, ['project', 'json', ...keys]);
  const print = (value: object) => {
    console.log(JSON.stringify(value, null, json ? undefined : 2));
    return 'allowed' in value && value.allowed === false ? 1 : 0;
  };
  if (action === 'init') {
    allow('mode');
    return print(await initGuard(root, requireValue('mode')));
  }
  if (action === 'inspect') {
    allow('sha256');
    return print(await inspectGuardPack(root, file!, get('sha256')));
  }
  if (action === 'policy') {
    allow();
    return print(await resolveGuardPolicy(root));
  }
  if (action === 'wire') {
    allow('manager', 'apply');
    return print(await wireGuardBuild(root, requireValue('manager'), get('apply')));
  }
  if (action === 'memory') {
    allow();
    return print(await readGuardMemory(root));
  }
  if (action === 'remember') {
    allow('note');
    await rememberGuardDecision(root, requireValue('note'));
    return print({ saved: true });
  }
  const options: GuardOptions = { strict: booleanOption(parsed, 'strict') };
  const owner = get('owner');
  if (owner !== undefined) options.owner = owner;
  if (action === 'watch') {
    allow('owner', 'strict');
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      await watchGuard(root, options, controller.signal, print);
      return 0;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  }
  if (action === 'finish') {
    allow('owner', 'strict');
    return print(await finishGuard(root, options));
  }
  allow('owner', 'strict', 'changed', ...(action === 'verify' ? ['apply'] : []));
  const changed = get('changed');
  if (changed !== undefined) options.changed = changed.split(',');
  if (action === 'check') return print(await guardFeedback(root, options));
  if (action === 'plan') return print(await planGuard(root, options));
  if (action === 'verify') return print(await verifyGuard(root, options, requireValue('apply')));
  throw new Error(guardHelp);
}
