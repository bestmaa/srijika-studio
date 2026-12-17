import { lstatSync, openSync, closeSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { JobQueue, JobStatus, QueueConfig } from '../queue.js';
import { schema, refresh } from './schema.js';
import { identifier, integer } from './limits.js';
import { enqueue, finish } from './commands.js';
import { claim } from './claim.js';

function filename(path?: string) {
  if (path === undefined) return ':memory:';
  if (!isAbsolute(path)) throw new Error('Use an absolute path for a durable queue.');
  try {
    closeSync(openSync(path, 'wx', 0o600));
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1 || (process.platform !== 'win32' && file.mode & 0o077))
    throw new Error('Use a private regular file for the queue.');
  return path;
}

export function sqliteQueue<T>({
  path,
  concurrency,
  leaseMs,
  now = Date.now,
}: QueueConfig): JobQueue<T> {
  integer(concurrency, 1, 10000);
  integer(leaseMs, 1, 2147483647);
  const db = new DatabaseSync(filename(path));
  try {
    schema(db, concurrency, leaseMs);
  } catch (error) {
    db.close();
    throw error;
  }
  let closed = false;
  function run<R>(action: (time: number) => R): Promise<R> {
    try {
      if (closed) throw new Error('Queue closed.');
      db.exec('BEGIN IMMEDIATE');
      try {
        const time = integer(now());
        refresh(db, time);
        const result = action(time);
        db.exec('COMMIT');
        return Promise.resolve(result);
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('Queue operation failed.'));
    }
  }
  return {
    enqueue: (job) => run((time) => enqueue(db, time, job)),
    claim: () => run((time) => claim<T>(db, time, concurrency, leaseMs)),
    ack: (token) => run((time) => finish(db, time, token)),
    retry: (token, delay) => run((time) => finish(db, time, token, integer(delay))),
    status: (id) =>
      run(() => {
        const row = db.prepare('SELECT state FROM queue_jobs WHERE id=?').get(identifier(id));
        return row ? (row['state'] as JobStatus) : null;
      }),
    close() {
      if (!closed) {
        db.close();
        closed = true;
      }
      return Promise.resolve();
    },
  };
}
