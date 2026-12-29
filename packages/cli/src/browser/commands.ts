import { watch } from 'node:fs';
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { SrijikaProjectFileSystem } from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';
import { runGame } from './game.js';
import { browserFiles } from './templates.js';
import { checkProjectPolicy, printProjectPolicy } from '../project-policy.js';
import {
  parseBrowserProfile as parseProfile,
  browserTemplateName as templateName,
  appendBrowserLevel as appendLevel,
  browserConfig,
  readBrowserLevels,
  inspectBrowser,
  browserManifest as manifest,
  browserProfile as profile,
  validateBrowserFiles as validate,
} from '@srijika/developer-engine';

export async function createBrowser(parsed: ParsedArguments, directory: string) {
  assertKnownOptions(parsed, ['template', 'bundle', 'json', 'no-install', 'no-open']);
  const kind = templateName(stringOption(parsed, 'template'));
  const bundled = booleanOption(parsed, 'bundle');
  const files = browserFiles(kind, bundled);
  const result = validate(new Map(Object.entries(files)), parseProfile(files[browserConfig] ?? ''));
  if (result.diagnostics.length) throw new Error(JSON.stringify(result.diagnostics));
  const root = resolve(directory);
  await SrijikaProjectFileSystem.open(dirname(root));
  await mkdir(root);
  for (const [name, text] of Object.entries(files)) {
    const path = resolve(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text.trimEnd() + '\n', { flag: 'wx' });
  }
  if (booleanOption(parsed, 'json'))
    console.log(JSON.stringify({ root, template: kind, files: Object.keys(files) }));
  else
    console.log(
      'Created ' +
        kind +
        ' project in ' +
        root +
        '. ' +
        (kind === 'vanilla' ? '' : 'Run npm install and npm run vendor there. ') +
        'Serve public/ over HTTP. ' +
        (bundled ? 'For dist/, run npm install and npm run build. ' : '') +
        'See README.md.',
    );
  return 0;
}

export async function addLevel(parsed: ParsedArguments) {
  const [, id, ...extra] = parsed.positionals;
  if (!id || extra.length) throw new Error('Provide exactly one level ID.');
  const fs = await SrijikaProjectFileSystem.open(stringOption(parsed, 'project') ?? process.cwd());
  const config = await profile(fs);
  if (config.gridVersion === 2) return runGame(parsed);
  assertKnownOptions(parsed, ['project', 'json', 'dry-run']);
  if (!config.grid) throw new Error('Expected a grid-v1 level manifest.');
  const read = async () => (await fs.readText(manifest, 262144)).source;
  const before = await read();
  const check = await inspectBrowser(fs, config);
  if (check.diagnostics.length)
    throw new Error('Resolve the project check first: ' + check.diagnostics[0]?.message);
  if ((await read()) !== before)
    throw new Error('The level manifest changed. Retry with the current file.');
  const previous = readBrowserLevels(before).at(-1)!.id;
  const after = appendLevel(before, id);
  if (Buffer.byteLength(after) > 262144) throw new Error('Level manifest exceeds 256 KiB.');
  const dryRun = booleanOption(parsed, 'dry-run');
  if (!dryRun) {
    const temp = fs.resolve(manifest + '.' + randomUUID() + '.tmp');
    await writeFile(temp, after, { flag: 'wx' });
    try {
      if ((await read()) !== before)
        throw new Error('The level manifest changed. Retry with the current file.');
      await rename(temp, fs.resolve(manifest));
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  }
  if (booleanOption(parsed, 'json'))
    console.log(
      JSON.stringify({
        dryRun,
        id,
        updated: [manifest],
        affectedLevels: [previous, id],
        tests: check.edges
          .filter((edge) => edge.kind === 'test' && edge.to === 'level:' + previous)
          .map((edge) => edge.from),
        levels: readBrowserLevels(after),
      }),
    );
  else console.log((dryRun ? 'Would append ' : 'Appended ') + id + ' to ' + manifest);
  return 0;
}

export async function checkBrowser(parsed: ParsedArguments, root: string) {
  assertKnownOptions(parsed, ['project', 'json', 'watch', 'check-js', 'code', 'all', 'visual']);
  if (parsed.positionals.length > 1) throw new Error('Provide one project path.');
  const modes = ['code', 'all', 'visual'].filter((flag) => booleanOption(parsed, flag));
  if (modes.length > 1) throw new Error('Choose only one of --code, --visual or --all.');
  if (modes.includes('visual'))
    throw new Error('Browser projects do not have a TSX v1 visual surface.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const json = booleanOption(parsed, 'json');
  const scan = async () => {
    const config = await profile(fs);
    config.checkJs ||= booleanOption(parsed, 'check-js');
    const [report, productPolicy] = await Promise.all([
      inspectBrowser(fs, config),
      checkProjectPolicy(fs.root),
    ]);
    if (json)
      console.log(
        JSON.stringify({ architecture: report, ui: null, ...(productPolicy && { productPolicy }) }),
      );
    else {
      for (const issue of report.diagnostics)
        console.log(issue.file + ':' + issue.line + ' [' + issue.owner + '] ' + issue.message);
      console.log(
        'Browser project, ' +
          report.checkedFiles +
          ' source modules, ' +
          report.diagnostics.length +
          ' errors. Visual editing unavailable.',
      );
      printProjectPolicy(productPolicy);
    }
    return report.diagnostics.length || productPolicy?.status === 'failed' ? 1 : 0;
  };
  if (!booleanOption(parsed, 'watch')) return scan();
  await new Promise<void>((done, reject) => {
    let timer: NodeJS.Timeout | undefined;
    let stopped = false;
    const watcher = watch(fs.root, { recursive: true }, (_, path) => {
      if (path && (path.startsWith('node_modules') || path.startsWith('.git/'))) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        pending = pending
          .then(async () => {
            if (!stopped) await scan();
          })
          .catch((error: unknown) => console.error(String(error)));
      }, 90);
    });
    function stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      watcher.close();
      process.off('SIGTERM', stop);
      process.off('SIGINT', stop);
      done();
    }
    function fail(error: unknown) {
      reject(error instanceof Error ? error : new Error(String(error)));
      stop();
    }
    watcher.once('error', fail);
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    // Subscribe before publishing the first report and keep each subsequent report in order.
    let pending = scan()
      .then(() => undefined)
      .catch(fail);
  });
  return 0;
}
export { browserConfig };
