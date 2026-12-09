import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { inspectBackend } from './compiler.js';
import { clientDeclarations, clientModule } from './client-artifact.js';
import {
  publicContract,
  openApi,
  breakingChanges,
  type PublicContract,
} from './public-contract.js';

export async function exportBackend(root: string, previous?: string) {
  const result = await inspectBackend(root);
  if (!result.model)
    throw new Error(
      result.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'),
    );
  const contract = publicContract(result.model);
  const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
  const files: Record<string, string> = {
    'contract.json': json(contract),
    'openapi.json': json(openApi(contract)),
    'client.mjs': clientModule(contract),
    'client.d.mts': clientDeclarations(contract),
  };
  const hash = createHash('sha256');
  for (const [name, text] of Object.entries(files)) hash.update(name + '\0' + text + '\0');
  const revision = hash.digest('hex');
  const fs = await SrijikaProjectFileSystem.open(root);
  const changes = previous
    ? breakingChanges(
        JSON.parse((await fs.readText(previous, 2 * 1024 * 1024)).source) as PublicContract,
        contract,
      )
    : [];
  const parent = '.srijika/generated/contracts';
  for (const dir of ['.srijika', '.srijika/generated', parent]) {
    try {
      await mkdir(fs.resolve(dir));
    } catch (e) {
      if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) throw e;
    }
    await fs.inspectDirectory(dir);
  }
  const dir = parent + '/' + revision;
  const staging = await mkdtemp(join(fs.resolve(parent), '.pending-'));
  try {
    for (const [name, body] of Object.entries(files))
      await writeFile(join(staging, name), body, { flag: 'wx' });
    try {
      await rename(staging, fs.resolve(dir));
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        ['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(String(error.code))
      ))
        throw error;
      await fs.inspectDirectory(dir);
      for (const [name, body] of Object.entries(files)) {
        if ((await fs.readText(dir + '/' + name, 8 * 1024 * 1024)).source !== body)
          throw new Error('Export conflict in ' + dir + '/' + name, { cause: error });
      }
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return { revision, directory: dir, files: Object.keys(files), breakingChanges: changes };
}
