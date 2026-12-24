import { acquireClaim, listClaims, releaseClaim, handoffClaim } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runClaims(parsed: ParsedArguments) {
  const [action, value, ...extra] = parsed.positionals;
  const get = (name: string) => stringOption(parsed, name);
  const requireValue = (name: string) => {
    const text = get(name);
    if (!text) throw new Error('Provide --' + name + '.');
    return text;
  };
  const root = get('project') ?? process.cwd();
  booleanOption(parsed, 'json');
  const flags =
    action === 'acquire'
      ? ['base', 'path', 'output', 'symbol', 'ttl', 'mode']
      : action === 'handoff'
        ? ['base', 'to', 'goal', 'approve']
        : [];
  assertKnownOptions(parsed, [
    'project',
    'json',
    ...(action === 'list' ? [] : ['owner']),
    ...flags,
  ]);
  if (extra.length || (action === 'list' ? value !== undefined : !value))
    throw new Error('Choose claims acquire <goal>, list, handoff <id> or release <id>.');
  if (action === 'list') {
    console.log(JSON.stringify(await listClaims(root)));
    return 0;
  }
  const owner = requireValue('owner');
  if (action === 'acquire' && value) {
    const path = get('path'),
      output = get('output'),
      symbol = get('symbol'),
      mode = get('mode') ?? 'write';
    if (!!path === !!output || (mode !== 'write' && mode !== 'read'))
      throw new Error('Choose --path or --output and a read or write mode.');
    const result = await acquireClaim(root, {
      goal: value,
      owner,
      base: requireValue('base'),
      mode,
      ttl: Number(get('ttl') ?? 900),
      path: path ?? output!,
      output: !!output,
      ...(symbol && { symbol }),
    });
    console.log(JSON.stringify(result));
    return result.acquired ? 0 : 1;
  }
  if (action === 'handoff' && value) {
    console.log(
      JSON.stringify(
        await handoffClaim(
          root,
          value,
          owner,
          requireValue('to'),
          requireValue('goal'),
          requireValue('base'),
          get('approve'),
        ),
      ),
    );
    return 0;
  }
  if (action === 'release' && value) {
    console.log(JSON.stringify(await releaseClaim(root, value, owner)));
    return 0;
  }
  throw new Error('Unknown claims action.');
}
