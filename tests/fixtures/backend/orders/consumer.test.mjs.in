import assert from 'node:assert/strict';
export async function verifyCancellation(client, id) {
  const [first, second] = await Promise.all([
    client.orders.cancel({ id, input: { grams: 100 } }),
    client.orders.cancel({ id, input: { grams: 100 } }),
  ]);
  for (const { data } of [first, second]) {
    assert.equal(data.status, 'cancelled');
    assert.equal(data.shipping_cents, 110);
    assert.equal(data.cancel_count, 1);
  }
}
