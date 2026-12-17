import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const manifest = 'packages/cli/scripts/workspace-inputs.json';

async function readInput(file: string) {
  const parts = file.split('/');
  if (parts.some((part) => !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(part)))
    throw new Error('Invalid workspace input path.');
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    if (!(await lstat(dir)).isDirectory()) throw new Error('Expected a directory for ' + file);
  }
  const path = join(root, file);
  const info = await lstat(path);
  if (!info.isFile()) throw new Error('Expected a regular file for ' + file);
  const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await input.stat();
    if (!actual.isFile() || info.dev !== actual.dev || info.ino !== actual.ino)
      throw new Error('Workspace input changed while opening ' + file);
    return (await input.readFile('utf8')).replaceAll('\r\n', '\n');
  } finally {
    await input.close();
  }
}

// Keep this list explicit so local files never enter a published starter.
export async function workspaceAssets(target: string): Promise<Record<string, string>> {
  const inputs: unknown = JSON.parse(await readInput(manifest));
  if (!inputs || typeof inputs !== 'object' || !Object.hasOwn(inputs, target))
    throw new Error('Unknown starter language.');
  const files: unknown = (inputs as Record<string, unknown>)[target];
  if (
    !Array.isArray(files) ||
    files.some((f: unknown) => typeof f !== 'string') ||
    !files.includes('LICENSE') ||
    new Set(files).size !== files.length
  )
    throw new Error('Expected unique workspace inputs including the license.');
  const assets: Record<string, string> = {};
  for (const file of files as string[]) assets[file] = await readInput(file);
  return assets;
}
