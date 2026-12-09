import {
  applyBackendEdit,
  planBackendEdit,
  queryBackend,
  type BackendEdit,
} from '@srijika/developer-engine';
import { assertKnownOptions, stringOption, type ParsedArguments } from './arguments.js';

export async function runBackendTools(parsed: ParsedArguments) {
  const [mode, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('Provide a single workspace or API directory.');
  const get = (name: string) => stringOption(parsed, name);
  if (mode === 'inspect' || mode === 'impact') {
    assertKnownOptions(parsed, [
      'node',
      'search',
      'direction',
      'revision',
      'limit',
      'offset',
      'json',
    ]);
    const direction = get('direction') ?? 'downstream';
    if (direction !== 'upstream' && direction !== 'downstream')
      throw new Error('Choose upstream or downstream.');
    if (mode === 'impact' && !get('node')) throw new Error('Provide --node <id>.');
    console.log(
      JSON.stringify(
        await queryBackend(root, get('node'), {
          direction,
          limit: Number(get('limit') ?? 20),
          offset: Number(get('offset') ?? 0),
          ...(get('search') && { search: get('search')! }),
          ...(get('revision') && { revision: get('revision')! }),
        }),
        null,
        2,
      ),
    );
    return 0;
  }
  assertKnownOptions(parsed, [
    'resource',
    'operation',
    'policy',
    'field',
    'flag',
    'enabled',
    'plan-id',
    'json',
  ]);
  const enabled = get('enabled');
  if (enabled !== 'true' && enabled !== 'false') throw new Error('Set --enabled true or false.');
  const change: BackendEdit = { resource: get('resource') ?? '', enabled: enabled === 'true' };
  for (const key of ['operation', 'policy', 'field', 'flag'] as const) {
    const v = get(key);
    if (v) change[key] = v;
  }
  const result =
    mode === 'plan'
      ? await planBackendEdit(root, change)
      : await applyBackendEdit(root, change, get('plan-id') ?? '');
  console.log(JSON.stringify(result, null, 2));
  return 0;
}
