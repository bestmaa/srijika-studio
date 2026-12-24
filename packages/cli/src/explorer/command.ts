import { goalDashboard } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';
import { startExplorer } from './server.js';

export async function runExplorer(parsed: ParsedArguments) {
  assertKnownOptions(parsed, ['port', 'json', 'no-activity']);
  const [, directory, ...extra] = parsed.positionals;
  const value = stringOption(parsed, 'port') ?? '0';
  if (extra.length || !/^\d{1,5}$/.test(value))
    throw new Error('Select one workspace directory and a numeric port.');
  const root = directory ?? process.cwd();
  const dashboard = (offset: number, pageRevision?: string) =>
    goalDashboard(root, { offset, includeStorage: true, ...(pageRevision && { pageRevision }) });
  const server = await startExplorer(root, {
    port: Number(value),
    ...(!booleanOption(parsed, 'no-activity') && { dashboard }),
  });
  const json = booleanOption(parsed, 'json');
  console.log(
    json
      ? JSON.stringify({ url: server.url, readOnly: true })
      : 'Srijika Studio · ' + server.url + '\nLocal read-only view. Press Ctrl+C to stop.',
  );
  try {
    await new Promise<void>((done) => {
      function stop() {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
        done();
      }
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
  } finally {
    await server.close();
  }
  return 0;
}
