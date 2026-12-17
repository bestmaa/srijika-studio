import { connect } from 'node:net';
import type { Client } from 'pg';
import { chromium } from 'playwright';
import { expect, vi } from 'vitest';
import { send, type Accounts } from './accounts.js';

export async function claimOwner(
  origin: string,
  proof: string,
  user: { username: string; password: string },
) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(origin + '/admin');
    for (const [name, value] of [
      ['Installation code', proof],
      ['Username', user.username],
      ['New password', user.password],
    ] as const)
      await page.getByLabel(name, { exact: true }).fill(value);
    await page.getByRole('button', { name: 'Create owner', exact: true }).click();
    await page.getByRole('button', { name: 'Continue to sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
  } catch {
    throw new Error('Could not complete first owner setup.');
  } finally {
    await browser.close();
  }
}

export async function menu(accounts: Accounts) {
  const { origin, sessions } = accounts;
  const filter = async (title: string) => {
    const query = new URLSearchParams({ 'filter.title': title });
    const result = await send(
      origin,
      '/api/meals?' + query.toString(),
      sessions.waiter.cookie,
      undefined,
      200,
    );
    return (result.body as { data: { title: string }[] }).data.map((meal) => meal.title);
  };
  expect(await filter('Lemon rice')).toEqual(['Lemon rice']);
  expect(await filter('Missing dish')).toEqual([]);
}

export async function noAdmin(origin: string, accounts: Accounts) {
  for (const path of [
    '/admin',
    '/admin/admin.js',
    '/api/_modules/auth/status',
    '/api/_admin/graph',
    '/api/_admin/capabilities',
  ]) {
    const reply = await fetch(origin + path, {
      headers: { cookie: accounts.sessions.owner.cookie },
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    await reply.body?.cancel();
    expect(reply.status, path).toBe(404);
  }
  await send(origin, '/api/_modules/auth/bootstrap', '', {}, 404);
  await menu(accounts);
  await send(origin, '/api/receipts', accounts.sessions.waiter.cookie, undefined, 403);
}

function refused(upstream: string) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: Number(new URL(upstream).port) });
    socket.setTimeout(500, () => socket.destroy());
    socket.once('connect', () => socket.destroy());
    socket.once('error', (e: NodeJS.ErrnoException) => resolve(e.code === 'ECONNREFUSED'));
    socket.once('close', () => resolve(false));
  });
}

// Interrupt the deployment only once the payment is blocked inside the actual PostgreSQL trigger.
export async function drain(
  admin: Client,
  accounts: Accounts,
  service: { upstream: string; close(): Promise<void> },
  tab_id: string,
) {
  await admin.query('BEGIN');
  let settlement, stopped;
  try {
    await admin.query("SET LOCAL idle_in_transaction_session_timeout='10s'");
    await admin.query('SELECT id FROM srijika_data.tabs WHERE id=$1 FOR UPDATE', [tab_id]);
    settlement = Promise.allSettled([
      send(accounts.origin, '/api/receipts', accounts.sessions.cashier.cookie, { tab_id }, 201),
    ]);
    await vi.waitFor(
      async () => {
        await admin.query('SELECT pg_stat_clear_snapshot()');
        const waits = await admin.query(
          "SELECT pid FROM pg_stat_activity WHERE usename='orders_runtime' AND datname=current_database() AND wait_event_type='Lock' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
        );
        expect(waits.rowCount).toBe(1);
      },
      { timeout: 3500, interval: 30 },
    );
    stopped = Promise.allSettled([service.close()]);
    await vi.waitFor(async () => expect(await refused(service.upstream)).toBe(true), {
      timeout: 3500,
      interval: 30,
    });
  } finally {
    await admin.query('ROLLBACK');
  }
  const [[reply], [exit]] = await Promise.all([settlement, stopped]);
  if (reply.status === 'rejected') throw reply.reason;
  if (exit.status === 'rejected') throw exit.reason;
  const { data } = reply.value.body as {
    data: { id: string; tab_id: string; total_cents: number };
  };
  expect(data.id).toMatch(/^[\da-f-]{36}$/u);
  expect(data).toEqual({ id: data.id, tab_id, total_cents: 2500 });
  return { tabId: tab_id, receiptId: data.id };
}
