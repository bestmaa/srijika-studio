import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { reactHooks } from './hooks-artifact.js';
import { inspectBackendIR } from './ir.js';
import type { BackendTarget } from './binding-plan.js';
import { clientArtifacts, databaseTypes } from './client-artifact.js';
import { publicContract, openApi, breakingChanges } from './public-contract.js';

export async function exportBackend(
  root: string,
  previous?: string,
  options: { react?: boolean; target?: BackendTarget } = {},
) {
  if (previous !== undefined && !previous.trim())
    throw new Error('Provide a non-empty contract path for --previous.');
  const result = await inspectBackendIR(root, options.target);
  if (!result.ir)
    throw new Error(
      result.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'),
    );
  const contract = publicContract(result.ir);
  const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
  const files: Record<string, string> = {
    'contract.json': json(contract),
    'openapi.json': json(openApi(contract)),
    ...clientArtifacts(contract),
    ...(options.react && { 'hooks.ts': reactHooks(contract) }),
  };
  const hash = createHash('sha256');
  for (const [name, text] of Object.entries(files)) hash.update(name + '\0' + text + '\0');
  const revision = hash.digest('hex');
  const fs = await SrijikaProjectFileSystem.open(root);
  const changes =
    previous !== undefined
      ? breakingChanges(JSON.parse((await fs.readText(previous, 2 * 1024 * 1024)).source), contract)
      : [];
  const directory = await publish(fs, 'contracts', revision, files);
  const types = databaseTypes(result.ir);
  const privateRevision = createHash('sha256').update(types).digest('hex');
  const serverDirectory = await publish(fs, 'database', privateRevision, { 'rows.ts': types });
  return {
    revision,
    directory,
    serverDirectory,
    files: Object.keys(files),
    breakingChanges: changes,
  };
}

export async function publish(
  fs: SrijikaProjectFileSystem,
  kind: string,
  revision: string,
  files: Record<string, string>,
) {
  const parent = '.srijika/generated/' + kind;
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
    for (const [name, body] of Object.entries(files)) {
      if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*)*$/.test(name))
        throw new Error('Invalid generated filename.');
      const parents = name.split('/').slice(0, -1);
      if (parents.length) await mkdir(join(staging, ...parents), { recursive: true });
      await writeFile(join(staging, name), body, { flag: 'wx' });
    }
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
  return dir;
}
