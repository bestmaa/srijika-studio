import assert from 'node:assert/strict';

import type { Meal, Row, Ticket } from './rows.js';
export type { Row, Ticket } from './rows.js';

export function ledger(rows: Row[], expected: Ticket[], meal: Meal) {
  assert.equal(rows.length, expected.length);
  assert.equal(new Set(expected.map((order) => order.tabId)).size, expected.length);
  assert.equal(new Set(rows.map((row) => row.receiptId)).size, expected.length);
  assert.equal(meal.price_cents, 1250);
  for (const ticket of expected) {
    const row = rows.find((r) => r.tabId === ticket.tabId);
    assert.deepEqual(row, {
      ...ticket,
      mealId: meal.id,
      preparation: 'ready',
      state: 'paid',
      quantity: 2,
      tabCents: 2500,
      receiptCents: 2500,
      delta: -2,
    });
  }
  const cents = rows.reduce((sum, row) => sum + row.receiptCents, 0);
  assert.equal(cents, 2500 * expected.length);
  assert.equal(meal.stock, 24 + rows.reduce((stock, row) => stock + row.delta, 0));
  return { paid: rows.length, cents, stock: meal.stock };
}
