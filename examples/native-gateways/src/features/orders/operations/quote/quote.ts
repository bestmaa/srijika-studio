import type { ActionContext } from '@srijika/cli/backend';

export async function quote({ db, row, input, gateway }: ActionContext) {
  const id = row['id'];
  await db.query('UPDATE srijika_data.orders SET shipping_cents=NULL WHERE id=$1', [id]);
  const result = await gateway('shipping', { grams: input['grams'] }, (output) => {
    const cents = output['cents'];
    return typeof cents === 'number' && cents >= 0 && cents <= 2147483647;
  });
  const { rows } = await db.query(
    'UPDATE srijika_data.orders SET shipping_cents=$1 WHERE id=$2 RETURNING *',
    [result['cents'], id],
  );
  if (!rows[0]) throw new Error('Unknown order.');
  return rows[0];
}
