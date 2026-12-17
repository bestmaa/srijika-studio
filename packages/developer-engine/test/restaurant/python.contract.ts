import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Ticket } from '../../../../examples/restaurant-pilot/checks/ledger.js';
import { withPostgres } from '../rust-postgres.js';
import { snapshot, type Database } from '../rust-rollout-postgres.js';
import { permissions, send, setup, type Accounts } from './accounts.js';
import { verifyBrowser } from './browser.js';
import { booking } from './business.js';
import { publicOrigin } from './origin.js';
import { buildPython } from './python-build.js';
import type { Mode } from './python-host.js';
import { claimOwner, drain, menu, noAdmin } from './python-switch.js';
import { failMovement } from './rollback.js';

async function pilot(work: string, db: Database, bin: string) {
  const services = await buildPython(work, db);
  let baseline = await snapshot(bin, db);
  const { history, schema } = baseline;
  const proxy = await publicOrigin(work, services.client);
  const { origin } = proxy;
  type Server = { upstream: string; close(): Promise<void> };
  async function stage(mode: Mode | 'typescript', run: (service: Server) => Promise<void>) {
    const server =
      mode === 'typescript'
        ? await services.hono(origin)
        : await services.python(mode, origin, proxy.directory);
    try {
      proxy.pointAt(server.upstream, mode === 'starter' || mode === 'headless');
      expect(await snapshot(bin, db), mode + ' startup').toEqual(baseline);
      await run(server);
    } finally {
      proxy.pointAt('');
      await server.close();
    }
    baseline = await snapshot(bin, db);
    expect(baseline.history).toEqual(history);
    expect(baseline.schema).toBe(schema);
  }
  let accounts: Accounts;
  let shop: Awaited<ReturnType<typeof booking>>;
  let transfer: string;
  const paid: Ticket[] = [];
  try {
    await stage('custom', async (server) => {
      // The custom application serves the API only. Its panel is on the public web server.
      const page = await fetch(server.upstream + '/admin', {
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      await page.body?.cancel();
      expect(page.status).toBe(404);
      accounts = await setup(services.api, origin, (proof, user) =>
        claimOwner(origin, proof, user),
      );
      shop = await booking(accounts, services.client);
      await permissions(accounts);
      await menu(accounts);
      paid.push(await verifyBrowser(origin, accounts.users));
      transfer = await shop.place();
      await shop.reconcile(db.admin, paid, { id: transfer, state: 'placed' });
    });
    await stage('typescript', async () => {
      await permissions(accounts);
      await menu(accounts);
      await shop.reconcile(db.admin, paid, { id: transfer, state: 'placed' });
      await shop.race(transfer, 'preparations');
      await shop.reconcile(db.admin, paid, { id: transfer, state: 'ready' });
    });
    await stage('starter', async (server) => {
      await permissions(accounts);
      await menu(accounts);
      await shop.reconcile(db.admin, paid, { id: transfer, state: 'ready' });
      paid.push({ tabId: transfer, receiptId: await shop.race(transfer, 'receipts') });
      paid.push(await verifyBrowser(origin, accounts.users));
      const pending = await shop.place();
      await shop.race(pending, 'preparations');
      const before = await snapshot(bin, db);
      await failMovement(db.admin, accounts, pending);
      expect(await snapshot(bin, db)).toEqual(before);
      await shop.reconcile(db.admin, paid, { id: pending, state: 'ready' });
      paid.push(await drain(db.admin, accounts, server, pending));
    });
    await stage('headless', async () => noAdmin(origin, accounts));
    await stage('typescript', async () => {
      await permissions(accounts);
      const last = paid.at(-1)!;
      await send(
        origin,
        '/api/receipts',
        accounts.sessions.cashier.cookie,
        { tab_id: last.tabId },
        409,
      );
      expect(await shop.reconcile(db.admin, paid)).toEqual({ paid: 4, cents: 10000, stock: 16 });
      await send(origin, '/api/_modules/auth/sign-out', accounts.sessions.waiter.cookie, {}, 200);
    });
    await stage('custom', async () => {
      await send(origin, '/api/_modules/auth/me', accounts.sessions.waiter.cookie, undefined, 401);
      await send(origin, '/api/tabs', accounts.sessions.waiter.cookie, undefined, 403);
      await send(origin, '/api/tabs', accounts.sessions.kitchen.cookie, undefined, 200);
      expect(await shop.reconcile(db.admin, paid)).toEqual({ paid: 4, cents: 10000, stock: 16 });
    });
    await services.verify();
  } finally {
    await proxy.close();
  }
}

it('preserves one restaurant client, browser accounts and settlement ledger across custom Python, Hono, ASGI and rollback', async () => {
  const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
  if (!bin || !process.env['SRIJIKA_TEST_PYTHON'])
    throw new Error('Set SRIJIKA_TEST_POSTGRES_BIN and SRIJIKA_TEST_PYTHON.');
  const work = await realpath(await mkdtemp(join(tmpdir(), 'restaurant-python-')));
  try {
    await withPostgres(work, bin, (db) => pilot(work, db, bin));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}, 240000);
