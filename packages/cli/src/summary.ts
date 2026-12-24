import { setTimeout as sleep } from 'node:timers/promises';
import {
  loadProjectImpact,
  refreshProjectSummary,
  discloseGraph,
  disclosurePolicy,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from './arguments.js';

export async function runSummary(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['project', 'watch', 'json']);
  const [mode] = parsed.positionals;
  const watch = booleanOption(parsed, 'watch');
  const root = stringOption(parsed, 'project') ?? process.cwd();
  if (
    parsed.positionals.length !== 1 ||
    (mode !== 'refresh' && mode !== 'check') ||
    (watch && mode === 'check')
  )
    throw new Error('Use summary refresh [--watch] or summary check.');
  const report = async () => {
    const result = await refreshProjectSummary(root, mode === 'check');
    console.log(
      booleanOption(parsed, 'json')
        ? JSON.stringify(result)
        : result.directory + ' ' + result.status + ' · ' + result.revision,
    );
    return result;
  };
  let current = await report();
  if (!watch) return current.status === 'stale' ? 1 : 0;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once('SIGINT', cancel);
  try {
    while (!stop.signal.aborted) {
      await sleep(1500, undefined, { signal: stop.signal });
      if (
        discloseGraph((await loadProjectImpact(root)).graph, await disclosurePolicy(root)).graph
          .revision !== current.revision
      )
        current = await report();
    }
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  } finally {
    process.off('SIGINT', cancel);
  }
  return 0;
}
