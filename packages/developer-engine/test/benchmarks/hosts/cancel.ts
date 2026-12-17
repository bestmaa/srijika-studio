import type { ActionContext } from '@srijika/cli/backend';

export async function cancel({ row, input, db }: ActionContext, quote: (grams: number) => number) {
  if (row['status'] === 'cancelled') return row;
  const id = row['id'];
  await db.query("UPDATE srijika_data.orders SET status='cancelling' WHERE id=$1", [id]);
  const cents = quote(Number(input['grams']));
  const result = await db.query(
    "UPDATE srijika_data.orders SET status='cancelled', shipping_cents=$1, cancel_count=COALESCE(cancel_count,0)+1 WHERE id=$2 RETURNING *",
    [cents, id],
  );
  return result.rows[0]!;
}
