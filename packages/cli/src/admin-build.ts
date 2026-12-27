import { lstat, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { bundleAdmin } from '../scripts/static-admin.mjs';
import { staticAdminConfig } from '@srijika/developer-engine';
import { workspaceChoice, choiceFile } from './workspace-choice.js';
import {
  assertKnownOptions,
  stringOption,
  booleanOption,
  type ParsedArguments,
} from './arguments.js';

declare const __SRIJIKA_PACKAGED__: boolean;
declare const __SRIJIKA_ADMIN__: Awaited<ReturnType<typeof bundleAdmin>>;
async function distribution() {
  if (typeof __SRIJIKA_PACKAGED__ === 'undefined')
    return (await import('../scripts/static-admin.mjs')).bundleAdmin();
  return __SRIJIKA_ADMIN__;
}

function html(mount: string, bundled: boolean) {
  return (
    '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="referrer" content="no-referrer">' +
    '<title>Administration</title><link rel="stylesheet" href="' +
    mount +
    '/admin.css">' +
    '<script type="module" src="' +
    mount +
    '/admin.js"></script></head>' +
    '<body><div id="app" data-mount="' +
    mount +
    '"' +
    (bundled ? '' : ' data-panels="split"') +
    '><p role="status">Opening workspace…</p>' +
    '<noscript>Enable JavaScript to open this admin.</noscript></div></body></html>\n'
  );
}

export async function buildStaticAdmin(parsed: ParsedArguments) {
  const [, action, root = process.cwd()] = parsed.positionals;
  if (action !== 'build' || parsed.positionals.length > 3)
    throw new Error('Use backend admin build [workspace] --out <new directory>.');
  assertKnownOptions(parsed, ['out', 'mount', 'brand', 'json', 'bundle']);
  booleanOption(parsed, 'json');
  const out = stringOption(parsed, 'out');
  if (!out?.trim()) throw new Error('Choose a new directory with --out.');
  const config = staticAdminConfig(
    stringOption(parsed, 'mount') ?? '/admin',
    stringOption(parsed, 'brand') ?? 'Srijika Studio',
  );
  const recipe = join(root, choiceFile);
  const stat = await lstat(recipe);
  if (!stat.isFile() || stat.size > 65536) throw new Error('Invalid backend workspace selection.');
  const choice = workspaceChoice(JSON.parse(await readFile(recipe, 'utf8')), true);
  if (
    choice.auth !== 'builtin' ||
    !choice.apps.includes('admin') ||
    (choice.adapter !== 'starter' && choice.target !== 'python')
  )
    throw new Error(
      'Select a starter with --apps admin and --auth builtin. Keep custom identity on your own frontend.',
    );
  const bundle = booleanOption(parsed, 'bundle');
  const { script, style, team, graph, bundled } = await distribution();
  const files = {
    'index.html': html(config.mount, bundle),
    'admin.json': JSON.stringify(config) + '\n',
    'admin.js': bundle ? bundled : script,
    ...(!bundle && { 'team.js': team, 'graph.js': graph }),
    'admin.css': style,
  };
  const directory = resolve(out);
  await mkdir(directory).catch(() => {
    throw new Error('Choose a new output directory in an existing writable folder.');
  });
  try {
    for (const [file, body] of Object.entries(files))
      await writeFile(join(directory, file), body, { flag: 'wx' });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  console.log(
    JSON.stringify({ directory, mount: config.mount, files: Object.keys(files) }, null, 2),
  );
  return 0;
}
