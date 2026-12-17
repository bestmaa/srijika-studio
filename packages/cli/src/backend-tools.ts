import { isAbsolute } from 'node:path';
import {
  applyBackendEdit,
  architectureImpact,
  queryImpact,
  backendTarget,
  planBackendEdit,
  queryBackend,
  type BackendEdit,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runBackendTools(parsed: ParsedArguments) {
  const [mode, root = process.cwd(), ...extra] = parsed.positionals;
  if (extra.length) throw new Error('Provide a single workspace or API directory.');
  const get = (name: string) => stringOption(parsed, name);
  if (mode === 'inspect' || mode === 'impact') {
    assertKnownOptions(parsed, [
      'node',
      'search',
      'architecture-only',
      'target',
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
    const options = {
      ...(get('target') && { target: backendTarget(get('target')) }),
      direction,
      limit: Number(get('limit') ?? 20),
      offset: Number(get('offset') ?? 0),
      ...(get('search') && { search: get('search')! }),
      ...(get('revision') && { revision: get('revision')! }),
    } as const;
    const result = booleanOption(parsed, 'architecture-only')
      ? queryImpact(
          (await architectureImpact(root, options.target ?? 'typescript')).graph,
          get('node'),
          options,
        )
      : await queryBackend(root, get('node'), options);
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  assertKnownOptions(parsed, [
    'resource',
    'operation',
    'policy',
    'field',
    'flag',
    'enabled',
    'studio-root',
    'plan-id',
    'json',
  ]);
  let project = root;
  if (booleanOption(parsed, 'studio-root')) {
    const selected = process.env['SRIJIKA_STUDIO_PROJECT_ROOT'];
    if (parsed.positionals.length !== 1 || !selected || !isAbsolute(selected))
      throw new Error('Studio must provide one absolute project directory.');
    project = selected;
  }
  const enabled = get('enabled');
  if (enabled !== 'true' && enabled !== 'false') throw new Error('Set --enabled true or false.');
  const change: BackendEdit = { resource: get('resource') ?? '', enabled: enabled === 'true' };
  for (const key of ['operation', 'policy', 'field', 'flag'] as const) {
    const v = get(key);
    if (v) change[key] = v;
  }
  const result =
    mode === 'plan'
      ? await planBackendEdit(project, change)
      : await applyBackendEdit(project, change, get('plan-id') ?? '');
  console.log(JSON.stringify(result, null, 2));
  return 0;
}
