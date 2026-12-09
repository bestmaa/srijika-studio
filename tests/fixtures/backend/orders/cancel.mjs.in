export async function cancel({ row, input, db, gateway }) {
  if (row.status === 'cancelled') return row;
  const { cents } = await gateway('shipping', { grams: input.grams });
  const result = await db.query(
    "UPDATE srijika_data.orders SET status='cancelled', shipping_cents=$1, cancel_count=COALESCE(cancel_count,0)+1 WHERE id=$2 RETURNING *",
    [cents, row.id],
  );
  return result.rows[0];
}
