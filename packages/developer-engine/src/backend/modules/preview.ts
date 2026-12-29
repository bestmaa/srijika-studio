import { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import type { BackendTarget } from '../binding-plan.js';
import { nativeReader } from '../declaration-readers.js';
import { inspectBackendProject } from '../compiler.js';
import { createBackendIR } from '../ir.js';
import { databaseSchema } from '../postgres-plan.js';
import { migrationPreview } from '../migrations.js';
import { databaseDriver } from '../database.js';
import type { PlannedFile } from './files.js';

export async function moduleMigration(
  directory: string,
  target: BackendTarget,
  files: PlannedFile[],
  prefix: string,
  resources: string[],
  removed: string[] = [],
) {
  const changes = new Map<string, string>();
  for (const file of files) {
    if (file.status === 'unchanged' || file.status === 'conflict') continue;
    if (
      file.path.startsWith(prefix + 'src/') &&
      (file.path.endsWith('.ts') || nativeReader(file.path))
    )
      changes.set(file.path.slice(prefix.length), file.source);
  }
  const { result, gateways } = await inspectBackendProject(
    directory,
    target,
    changes,
    undefined,
    undefined,
    new Set(
      removed
        .filter((file) => file.startsWith(prefix + 'src/'))
        .map((file) => file.slice(prefix.length)),
    ),
  );
  if (!result.model)
    throw new Error(
      'Resolve backend diagnostics before installing modules: ' + result.diagnostics[0]?.message,
    );
  const schema = databaseSchema(createBackendIR(result.model, gateways));
  const fs = await SrijikaProjectFileSystem.open(directory);
  const { migrations, statements, summary } = await migrationPreview(fs, schema);
  const command =
    target === 'typescript'
      ? 'srijika backend setup .'
      : 'srijika backend migrate plan . --target ' + target + ' --dry-run';
  return {
    history: migrations.map((m) => [m.id, m.checksum, m.sqlite?.checksum]),
    migration: {
      directory,
      command,
      resources,
      driver: await databaseDriver(directory),
      sql: statements,
      id: summary.id,
      script: summary.sql,
      warnings: summary.warnings,
    },
  };
}
