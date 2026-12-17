import type { DatabaseSync } from 'node:sqlite';
import type { Job } from '../queue.js';
import { identifier, integer, payload } from './limits.js';

export function enqueue<T>(db: DatabaseSync, now: number, job: Job<T>) {
  const id = identifier(job.id);
  const body = payload(job.payload);
  const previous = db.prepare('SELECT payload FROM queue_jobs WHERE id=?').get(id);
  if (previous) {
    if (previous['payload'] !== body) throw new Error('Job ID already has a different payload.');
    return;
  }
  const attempts = integer(job.maxAttempts, 1, 1000000);
  const deadline = integer(job.deadlineMs, 1);
  db.prepare(
    `INSERT INTO queue_jobs(id,payload,deadline,budget,due,state) VALUES (?,?,?,?,?,?)`,
  ).run(id, body, deadline, attempts, now, deadline <= now ? 'expired' : 'pending');
}
export function finish(db: DatabaseSync, now: number, token: string, delay?: number) {
  const due = delay === undefined ? now : integer(now + integer(delay));
  const result = db
    .prepare(
      `UPDATE queue_jobs SET token=NULL, until_ms=NULL, due=?,
    state=CASE WHEN ?=1 THEN 'done' WHEN attempts>=budget THEN 'exhausted'
    WHEN ?>=deadline THEN 'expired' ELSE 'pending' END
    WHERE state='leased' AND token=?`,
    )
    .run(due, Number(delay === undefined), due, identifier(token));
  if (!result.changes) throw new Error('Stale or unknown queue lease.');
}
