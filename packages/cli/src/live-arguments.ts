import { assertKnownOptions, stringOption, type ParsedArguments } from './arguments.js';
import { validateLiveQuery } from '../../developer-engine/src/backend/live-input.js';

export function liveArguments(parsed: ParsedArguments) {
  assertKnownOptions(parsed, [
    'project',
    'revision',
    'tokens',
    'limit',
    'ack',
    'json',
    'require-live',
  ]);
  const get = (key: string) => stringOption(parsed, key);
  const ack = get('ack'),
    revision = get('revision');
  const query = {
    selector: parsed.positionals[1],
    ...(ack !== undefined && { ack }),
    ...(revision !== undefined && { revision }),
    ...(get('tokens') !== undefined && { tokens: Number(get('tokens')) }),
    ...(get('limit') !== undefined && { limit: Number(get('limit')) }),
  };
  validateLiveQuery(query);
  return query;
}
