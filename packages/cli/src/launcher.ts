import type * as Commands from './cli.js';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SrijikaProjectFileSystem } from '../../developer-engine/src/project-filesystem.js';
import { requestLive, unavailable } from '../../developer-engine/src/backend/live-wire.js';
import { booleanOption, parseSrijikaArguments, stringOption } from './arguments.js';
import { liveArguments } from './live-arguments.js';

declare const __SRIJIKA_VERSION__: string;
const runtime = './cli-main.mjs';
const full = (): Promise<typeof Commands> => import(runtime);

export const SRIJIKA_CLI_VERSION = __SRIJIKA_VERSION__;

// A read that connects to a running session does not load the compilers.
// Delegate to the full client for offline fallback and all other commands.
export async function runSrijikaCli(args = process.argv.slice(2)) {
  if (args.length === 1 && ['--version', '-v', 'version'].includes(args[0]!)) {
    console.log(SRIJIKA_CLI_VERSION);
    return 0;
  }
  if (args[0] === 'live' && args[1] === 'read') {
    const parsed = parseSrijikaArguments(args.slice(1), 'live');
    if (!parsed.options.has('help') && parsed.positionals.length === 2) {
      const query = liveArguments(parsed);
      const required = booleanOption(parsed, 'require-live');
      const { root } = await SrijikaProjectFileSystem.open(
        stringOption(parsed, 'project') ?? process.cwd(),
      );
      try {
        const page = await requestLive(root, query);
        if (!page) throw new Error('Missing inspection response.');
        console.log(JSON.stringify(page));
        return 0;
      } catch (error) {
        if (!unavailable(error)) throw error;
        if (required)
          throw new Error('No live session for the selected project.', { cause: error });
      }
    }
  }
  return (await full()).runSrijikaCli(args);
}

function isDirect() {
  try {
    return (
      !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
    );
  } catch {
    return false;
  }
}

if (isDirect()) {
  runSrijikaCli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error('Srijika: ' + (error instanceof Error ? error.message : String(error)));
      process.exitCode = 1;
    });
}
