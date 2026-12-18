import type { ActionContext } from '@srijika/cli/backend';

export async function summary({ gateway, input, db, row }: ActionContext) {
  if (input['confirmed'] !== true) throw new Error('Confirmation required.');
  if (row['gross'] !== null) return row;
  const values = { morning: row['morning'], evening: row['evening'] };
  const { gross } = await gateway('sales', values);
  if (typeof gross !== 'number' || gross < 0 || gross >= 2 ** 31) throw new Error('Invalid gross.');
  const table = db.dialect === 'sqlite' ? '"srijika_data_orders"' : 'srijika_data.orders';
  const { rows } = await db.query(
    'UPDATE ' + table + ' SET gross=$1 WHERE id=$2 AND gross IS NULL RETURNING *',
    [gross, row['id']],
  );
  if (!rows[0]) throw new Error('Missing order.');
  return rows[0];
}
