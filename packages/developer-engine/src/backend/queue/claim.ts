import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Lease } from '../queue.js';

export function claim<T>(
  db: DatabaseSync,
  now: number,
  concurrency: number,
  leaseMs: number,
): Lease<T> | null {
  const row = db
    .prepare(
      `SELECT id,payload,deadline,budget,attempts,due FROM queue_jobs
    WHERE state='pending' AND due<=? AND
    (SELECT COUNT(*) FROM queue_jobs WHERE state='leased')<?
    ORDER BY due,id LIMIT 1`,
    )
    .get(now, concurrency);
  if (!row) return null;
  const id = String(row['id']);
  const deadlineMs = Number(row['deadline']);
  const untilMs = Math.min(deadlineMs, now + leaseMs);
  const token = randomUUID();
  db.prepare(
    `UPDATE queue_jobs SET state='leased', attempts=attempts+1, token=?, until_ms=? WHERE id=?`,
  ).run(token, untilMs, id);
  return {
    id,
    deadlineMs,
    readyAtMs: Number(row['due']),
    token,
    untilMs,
    payload: JSON.parse(String(row['payload'])) as T,
    attempt: Number(row['attempts']) + 1,
    maxAttempts: Number(row['budget']),
  };
}
