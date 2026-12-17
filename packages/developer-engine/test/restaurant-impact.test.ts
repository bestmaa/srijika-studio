import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';
import { traceImpact } from '../src/backend/impact.js';
import { ledger } from '../../../examples/restaurant-pilot/checks/ledger.js';
import { pilot } from './restaurant/origin.js';

it('traces the menu price into staff screens, the database and receipt checks', async () => {
  const { graph } = await loadBackendImpact(pilot);
  const price = traceImpact(graph, 'meals/field/price_cents', 'downstream', { limit: 100 });
  const ids = price.items.map((r) => r.node.id);
  expect(ids).toEqual(
    expect.arrayContaining([
      'screen/menu',
      'screen/tickets',
      'screen/payment',
      'test/ledger',
      'tabs/field/total_cents',
      'receipts/field/total_cents',
    ]),
  );
  expect(price.items.find((i) => i.node.id === 'test/ledger')?.node.kind).toBe('test');
  const paths = price.items.find((r) => r.node.id === 'screen/payment')!.path;
  expect(paths.filter((step) => step.location.file === 'workflow.sql')).toHaveLength(2);
  const inputs: Record<string, string> = {
    'screen/menu': 'meal.price_cents',
    'screen/tickets': 'row.total_cents',
    'screen/payment': 'row.total_cents',
    'test/ledger': 'meal.price_cents',
  };
  for (const [id, token] of Object.entries(inputs)) {
    const loc = graph.nodes.find((node) => node.id === id)!.location;
    expect((await readFile(join(pilot, loc.file), 'utf8')).split('\n')[loc.line - 1]).toContain(
      token,
    );
  }
});
it('rejects receipt, stock and movement drift even if the ticket count matches', () => {
  const ticket = { tabId: 'ticket', receiptId: 'receipt' };
  const row = {
    ...ticket,
    mealId: 'meal',
    state: 'paid',
    preparation: 'ready',
    quantity: 2,
    delta: -2,
    receiptCents: 2500,
    tabCents: 2500,
  };
  const meal = { id: 'meal', price_cents: 1250, stock: 22 };
  expect(ledger([row], [ticket], meal)).toEqual({ paid: 1, cents: 2500, stock: 22 });
  for (const change of [
    { receiptId: 'other' },
    { receiptCents: 2499 },
    { tabCents: 2200 },
    { state: 'ready' },
    { delta: -1 },
  ]) {
    expect(() => ledger([{ ...row, ...change }], [ticket], meal)).toThrow();
  }
  expect(() => ledger([row], [ticket], { ...meal, stock: 24 })).toThrow();
});
