import { expect } from 'vitest';
import type { Client } from 'pg';
import { send, type Accounts } from './accounts.js';

// A sequence advance survives rollback. Prove the write reached the last trigger.
export async function failMovement(admin: Client, accounts: Accounts, tab_id: string) {
  await admin.query(
    'CREATE SEQUENCE srijika_data.pilot_probe; ' +
      'CREATE FUNCTION srijika_data.fail_after_stock() RETURNS trigger LANGUAGE plpgsql AS $$ ' +
      "BEGIN PERFORM nextval('srijika_data.pilot_probe'); " +
      "RAISE EXCEPTION 'pilot failure' USING ERRCODE = '23514'; END; $$; " +
      'CREATE TRIGGER fail_after_stock AFTER INSERT ON srijika_data.movements ' +
      'FOR EACH ROW EXECUTE FUNCTION srijika_data.fail_after_stock()',
  );
  try {
    await send(accounts.origin, '/api/receipts', accounts.sessions.cashier.cookie, { tab_id }, 409);
    const probe = await admin.query<{ is_called: boolean }>(
      'SELECT is_called FROM srijika_data.pilot_probe',
    );
    expect(probe.rows).toEqual([{ is_called: true }]);
  } finally {
    await admin.query(
      'DROP TRIGGER fail_after_stock ON srijika_data.movements; ' +
        'DROP FUNCTION srijika_data.fail_after_stock(); DROP SEQUENCE srijika_data.pilot_probe',
    );
  }
}
