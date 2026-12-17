import { createHash } from 'node:crypto';
import type { SqlConnection } from './database.js';
import type { HistoryRow, Migration } from './migrations.js';
import { planDatabase, type DatabaseSchema } from './postgres-plan.js';

export class HistoryError extends Error {}

export async function recordedHistory(db: SqlConnection, migrations: Migration[]) {
  const exists = await db.query<{ name: string | null }>(
    "SELECT to_regclass('srijika_meta.migrations')::text AS name",
  );
  const saved = exists.rows[0]?.name
    ? (await db.query<HistoryRow>('SELECT id, checksum FROM srijika_meta.migrations ORDER BY id'))
        .rows
    : [];
  for (const [index, row] of saved.entries()) {
    if (migrations[index]?.id !== row.id || migrations[index]?.checksum !== row.checksum)
      throw new HistoryError(
        'Migration history conflict at version ' + String(index + 1).padStart(6, '0') + '.',
      );
  }
  return saved;
}

export function historyReviewId(entries: readonly { id: string; checksum: string }[]) {
  const data = entries.map(({ id, checksum }) => [id, checksum]);
  return createHash('sha256')
    .update(JSON.stringify(['srijika.postgres.review', 1, data]))
    .digest('hex');
}

// Only byte-identical planner output qualifies for automatic, non-destructive apply.
function requiresReview(previous: DatabaseSchema, migration: Migration) {
  const { sql, schema } = migration;
  const rename =
    /ALTER TABLE "srijika_data"\."([a-z][a-z0-9_]*)" RENAME COLUMN "([a-z][a-z0-9_]*)" TO "([a-z][a-z0-9_]*)";/u.exec(
      sql,
    );
  const hint = rename ? rename[1] + '.' + rename[2] + '=' + rename[3] : undefined;
  try {
    const generated = planDatabase(previous, schema, hint).sql;
    if (generated.map((line) => line + ';').join('\n') + '\n' !== sql) return true;
  } catch {
    return true;
  }
  for (const [id, fields] of Object.entries(previous)) {
    if (!Object.hasOwn(schema, id)) return true;
    for (const [key, field] of Object.entries(fields)) {
      const name = rename && rename[1] === id && rename[2] === key ? rename[3]! : key;
      const next = schema[id]?.[name];
      if (
        !next ||
        next.type !== field.type ||
        (field.required && !next.required) ||
        (field.unique && !next.unique) ||
        (field.references && field.references !== next.references)
      )
        return true;
    }
  }
  return false;
}

export function reviewPending(migrations: Migration[], applied: number) {
  return migrations.some(
    (migration, index) =>
      index >= applied && requiresReview(migrations[index - 1]?.schema ?? {}, migration),
  )
    ? historyReviewId(migrations)
    : undefined;
}

export function checkReview(
  migrations: Migration[],
  reviewId: string | undefined,
  review: string | undefined,
) {
  if ((reviewId && !review) || (review !== undefined && review !== historyReviewId(migrations)))
    throw new HistoryError(
      'Migration review required. Inspect the pending SQL and pass the current --review ID.',
    );
}
