import type { AdapterContext } from '@srijika/cli/adapter';
import type { JobQueue } from '@srijika/cli/queue';

export type Report = { order: string };

// The committed order doubles as a durable outbox entry until gross is recorded.
export async function publish(
  context: AdapterContext,
  queue: JobQueue<Report>,
  deadlineMs: number,
) {
  const { rows } = await context.transaction(async (db) => {
    const table = db.dialect === 'sqlite' ? '"srijika_data_orders"' : 'srijika_data.orders';
    return db.query<{ id: string }>('SELECT id FROM ' + table + ' WHERE gross IS NULL');
  });
  for (const { id } of rows) {
    await queue.enqueue({ id, payload: { order: id }, deadlineMs, maxAttempts: 3 });
  }
}
