import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { Client } from 'pg';
import { expect } from 'vitest';
import {
  ledger,
  type Row,
  type Ticket,
} from '../../../../examples/restaurant-pilot/checks/ledger.js';
import { send, type Accounts } from './accounts.js';

interface Meal {
  id: string;
  title: string;
  stock: number;
  price_cents: number;
}
interface Tab {
  id: string;
  state: string;
  meal_id: string;
  total_cents: number;
  request_key: string;
  quantity: number;
}
interface Receipt {
  id: string;
  tab_id: string;
  total_cents: number;
}
interface List<T> {
  list(): Promise<{ data: T[] }>;
}
interface SDK {
  createClient(config: { baseUrl: string; headers: { cookie: string } }): {
    meals: List<Meal>;
    tabs: List<Tab>;
    receipts: List<Receipt>;
    preparations: List<{ tab_id: string; state: string }>;
    movements: List<{ tab_id: string; delta: number; meal_id: string }>;
  };
}
export async function booking(api: Accounts, clientPath: string) {
  const { origin, sessions } = api;
  const module = (await import(pathToFileURL(clientPath).href)) as SDK;
  const sdk = module.createClient({ baseUrl: origin, headers: { cookie: sessions.owner.cookie } });
  const [meal] = (await sdk.meals.list()).data;
  if (!meal || meal.title !== 'Lemon rice' || meal.stock !== 24 || meal.price_cents !== 1250)
    throw new Error('Unexpected menu.');
  async function place() {
    const input = { meal_id: meal!.id, quantity: 2, request_key: randomUUID() };
    const { body } = await send(origin, '/api/tabs', sessions.waiter.cookie, input, 201);
    const { id } = (body as { data: Tab }).data;
    expect(body).toEqual({ data: { ...input, id, state: 'placed', total_cents: 2500 } });
    await send(origin, '/api/tabs', sessions.waiter.cookie, input, 409);
    await send(origin, '/api/preparations', sessions.waiter.cookie, { tab_id: id }, 403);
    await send(origin, '/api/receipts', sessions.cashier.cookie, { tab_id: id }, 409);
    return id;
  }
  async function race(tab_id: string, stage: 'preparations' | 'receipts') {
    const cookie = (stage === 'preparations' ? sessions.kitchen : sessions.cashier).cookie;
    const replies = await Promise.all(
      [1, 2].map(() => send(origin, '/api/' + stage, cookie, { tab_id })),
    );
    expect(replies.map((r) => r.status).sort(), stage).toEqual([201, 409]);
    const failed = replies.find((r) => r.status === 409)!;
    expect(failed.body).toEqual({ error: 'The operation conflicts with existing data.' });
    const { data } = replies.find((r) => r.status === 201)!.body as { data: { id: string } };
    expect(data.id).toMatch(/^[\da-f-]{36}$/u);
    expect(data).toEqual({
      id: data.id,
      tab_id,
      ...(stage === 'preparations' ? { state: 'ready' } : { total_cents: 2500 }),
    });
    return data.id;
  }
  async function reconcile(
    admin: Client,
    paid: Ticket[],
    pending?: { id: string; state: 'placed' | 'ready' },
  ) {
    const [meals, tabs, prep, receipts, movements] = await Promise.all([
      sdk.meals.list(),
      sdk.tabs.list(),
      sdk.preparations.list(),
      sdk.receipts.list(),
      sdk.movements.list(),
    ]);
    expect(meals.data).toEqual([{ ...meal, stock: 24 - 2 * paid.length }]);
    const pendingIds = pending ? [pending.id] : [];
    const ids = paid.map((t) => t.tabId);
    expect(tabs.data.map((t) => t.id).sort()).toEqual([...ids, ...pendingIds].sort());
    expect(new Set(tabs.data.map((t) => t.request_key)).size).toBe(tabs.data.length);
    for (const tab of tabs.data) {
      expect(tab).toMatchObject({
        quantity: 2,
        meal_id: meal!.id,
        state: pending?.id === tab.id ? pending.state : 'paid',
        total_cents: 2500,
      });
    }
    expect(prep.data.map((p) => p.tab_id).sort()).toEqual(
      [...ids, ...(pending?.state === 'ready' ? pendingIds : [])].sort(),
    );
    expect(prep.data.every((p) => p.state === 'ready')).toBe(true);
    expect(receipts.data).toHaveLength(paid.length);
    expect(movements.data).toHaveLength(paid.length);
    for (const ticket of paid) {
      expect(receipts.data).toContainEqual({
        id: ticket.receiptId,
        tab_id: ticket.tabId,
        total_cents: 2500,
      });
      expect(movements.data).toContainEqual(
        expect.objectContaining({ tab_id: ticket.tabId, meal_id: meal!.id, delta: -2 }),
      );
    }
    const { rows } = await admin.query<Row>(
      'SELECT t.id AS "tabId", r.id AS "receiptId", t.meal_id AS "mealId", p.state AS preparation, ' +
        't.state,t.quantity,t.total_cents AS "tabCents",r.total_cents AS "receiptCents",m.delta ' +
        'FROM srijika_data.tabs t JOIN srijika_data.receipts r ON t.id=r.tab_id ' +
        'JOIN srijika_data.preparations p ON t.id=p.tab_id ' +
        'JOIN srijika_data.movements m ON t.id=m.tab_id AND m.meal_id=t.meal_id',
    );
    return ledger(rows, paid, meals.data[0]!);
  }
  return { place, race, reconcile };
}
