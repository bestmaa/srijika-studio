import type { DatabaseSync } from 'node:sqlite';

const applicationId = 0x534a5131;

export function schema(db: DatabaseSync, concurrency: number, lease: number) {
  db.exec('PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
  try {
    const owner = db.prepare('PRAGMA application_id').get()?.['application_id'];
    if (owner !== applicationId) {
      if (owner !== 0 || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get())
        throw new Error('Use a dedicated queue database.');
      db.exec('PRAGMA application_id=' + applicationId);
    }
    initialize(db, concurrency, lease);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function initialize(db: DatabaseSync, concurrency: number, lease: number) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS queue_settings (
      version INTEGER PRIMARY KEY CHECK (version=1), concurrency INTEGER NOT NULL, lease INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS queue_jobs (
      id TEXT PRIMARY KEY, payload TEXT NOT NULL, deadline INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, budget INTEGER NOT NULL, due INTEGER NOT NULL,
      token TEXT UNIQUE, until_ms INTEGER, state TEXT NOT NULL DEFAULT 'pending'
    ) STRICT;
    CREATE INDEX IF NOT EXISTS queue_due ON queue_jobs(state,due,id);
    CREATE INDEX IF NOT EXISTS queue_leases ON queue_jobs(state,until_ms);`);
  db.prepare('INSERT OR IGNORE INTO queue_settings VALUES(1,?,?)').run(concurrency, lease);
  const settings = db.prepare('SELECT * FROM queue_settings WHERE version=1').get();
  if (settings?.['concurrency'] !== concurrency || settings['lease'] !== lease)
    throw new Error('Queue settings differ from the existing store.');
}
export function refresh(db: DatabaseSync, now: number) {
  db.prepare(
    `UPDATE queue_jobs SET state='expired', token=NULL, until_ms=NULL
    WHERE state IN ('pending','leased') AND deadline<=?`,
  ).run(now);
  db.prepare(
    `UPDATE queue_jobs SET state=CASE WHEN attempts>=budget THEN 'exhausted' ELSE 'pending' END,
    token=NULL, due=until_ms, until_ms=NULL WHERE state='leased' AND until_ms<=?`,
  ).run(now);
}
