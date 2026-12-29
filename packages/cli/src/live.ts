import {
  readLiveContext,
  startLiveInspection,
  stopLiveInspection,
} from '@srijika/developer-engine';
import { liveArguments } from './live-arguments.js';
import {
  booleanOption,
  assertKnownOptions,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runLive(parsed: ParsedArguments) {
  const [command, selector, ...extra] = parsed.positionals;
  const get = (key: string) => stringOption(parsed, key);
  const root = get('project') ?? process.cwd();
  assertKnownOptions(
    parsed,
    command === 'read'
      ? ['project', 'revision', 'tokens', 'limit', 'ack', 'json', 'require-live']
      : ['project'],
  );
  if (!extra.length && command === 'read' && selector) {
    const page = await readLiveContext(root, liveArguments(parsed), {
      required: booleanOption(parsed, 'require-live'),
    });
    console.log(JSON.stringify(page));
    return 0;
  }
  if (parsed.positionals.length !== 1 || (command !== 'serve' && command !== 'stop'))
    throw new Error('Use live serve, live read <selector> or live stop.');
  if (command === 'stop') {
    await stopLiveInspection(root);
    console.log(JSON.stringify({ stopped: true }));
    return 0;
  }
  const session = await startLiveInspection(root);
  const close = () => void session.stop();
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  try {
    console.log(JSON.stringify({ ready: true, version: 1 }));
    await session.stopped;
  } finally {
    process.off('SIGINT', close);
    process.off('SIGTERM', close);
    await session.stop();
  }
  return 0;
}
