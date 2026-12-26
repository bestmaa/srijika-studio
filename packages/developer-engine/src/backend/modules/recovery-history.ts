import { databaseDriver } from '../database.js';
import { readMigrations } from '../migrations.js';
import { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import { digest } from './files.js';

export async function moduleMigrationHistory(root: string | undefined) {
  if (!root) return { kind: 'none' as const, revision: '' };
  const fs = await SrijikaProjectFileSystem.open(root);
  const migrations = await readMigrations(root);
  const saved = migrations.map(({ id, checksum, sqlite }) => [id, checksum, sqlite?.checksum]);
  if ((await databaseDriver(root)) !== 'sqlite')
    return { kind: 'history-only' as const, revision: digest(JSON.stringify(saved)) };

  const directory = '.srijika/local-db/';
  const file = directory + 'data.sqlite';
  const exists = await fs.isRegularFile(file);
  if (!exists) return { kind: 'sqlite' as const, revision: digest(JSON.stringify([saved, false])) };
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (await fs.isRegularFile(file + suffix))
      throw new Error(
        'Stop the API and complete the SQLite transaction or checkpoint before recovery.',
      );
  }
  if ((await fs.inspectRegularFile(file)).nlink !== 1)
    throw new Error('The local SQLite database must have a single link.');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(fs.resolve(file), { readOnly: true });
  try {
    const table = db
      .prepare("SELECT type FROM sqlite_schema WHERE name='srijika_migrations'")
      .get();
    if (table && table['type'] !== 'table') throw new Error('Unexpected SQLite migration history.');
    const rows = table
      ? db
          .prepare(
            'SELECT substr(id, 1, 7) AS id, substr(checksum, 1, 65) AS checksum FROM srijika_migrations ORDER BY id LIMIT 4097',
          )
          .all()
      : [];
    if (
      rows.length > 4096 ||
      rows.some(
        (row, i) =>
          row['id'] !== migrations[i]?.id || row['checksum'] !== migrations[i]?.sqlite?.checksum,
      )
    )
      throw new Error('SQLite migration history is incompatible with the project.');
    return { kind: 'sqlite' as const, revision: digest(JSON.stringify([saved, true, rows])) };
  } finally {
    db.close();
  }
}
