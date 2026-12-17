import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import type { Ticket } from '../../../../examples/restaurant-pilot/checks/ledger.js';
import { snapshot, type Database } from '../rust-rollout-postgres.js';
import { withPostgres } from '../rust-postgres.js';
import { build, type Target } from './build.js';
import { publicOrigin } from './origin.js';
import { setup, permissions } from './accounts.js';
import { booking } from './business.js';
import { failMovement } from './rollback.js';
import { verifyBrowser } from './browser.js';

async function pilot(work: string, db: Database, bin: string, images: string) {
  const services = await build(work, db);
  const paid: Ticket[] = [];
  let baseline = await snapshot(bin, db);
  const schema = baseline.schema;
  const history = baseline.history;
  const proxy = await publicOrigin(work, services.client);
  async function stage(target: Target, run: () => Promise<void>) {
    const service = await services.start(target, proxy.origin);
    try {
      proxy.pointAt(service.upstream);
      expect(await snapshot(bin, db), target + ' startup').toEqual(baseline);
      await run();
    } finally {
      proxy.pointAt('');
      await service.close();
    }
    baseline = await snapshot(bin, db);
    expect(baseline.schema).toBe(schema);
    expect(baseline.history).toEqual(history);
  }
  let accounts: Awaited<ReturnType<typeof setup>>;
  let shop: Awaited<ReturnType<typeof booking>>;
  let transfer: string;
  try {
    for (const target of ['typescript', 'rust', 'go'] as const) {
      await stage(target, async () => {
        if (target === 'typescript') {
          accounts = await setup(services.api, proxy.origin);
          shop = await booking(accounts, services.client);
        }
        await permissions(accounts);
        if (target === 'rust')
          await shop.reconcile(db.admin, paid, { id: transfer, state: 'placed' });
        if (target === 'go') await shop.reconcile(db.admin, paid, { id: transfer, state: 'ready' });
        const tabId = await shop.place();
        await shop.race(tabId, 'preparations');
        const before = await snapshot(bin, db);
        await failMovement(db.admin, accounts, tabId);
        const after = await snapshot(bin, db);
        for (const table of ['meals', 'tabs', 'receipts', 'movements', 'preparations']) {
          expect(after.summaries[table], table + ' after failed settlement').toEqual(
            before.summaries[table],
          );
        }
        paid.push({ tabId, receiptId: await shop.race(tabId, 'receipts') });
        const directory = join(images, target);
        await mkdir(directory);
        paid.push(await verifyBrowser(proxy.origin, accounts.users, directory));
        await permissions(accounts);
        if (target === 'typescript') transfer = await shop.place();
        if (target === 'rust') await shop.race(transfer, 'preparations');
        if (target === 'go')
          paid.push({ tabId: transfer, receiptId: await shop.race(transfer, 'receipts') });
        const pending =
          target === 'go'
            ? undefined
            : { id: transfer, state: target === 'rust' ? ('ready' as const) : ('placed' as const) };
        const totals = await shop.reconcile(db.admin, paid, pending);
        console.log(target, totals, pending?.state ?? 'settled');
      });
    }
    for (const target of ['go', 'typescript'] as const) {
      await stage(target, async () => {
        await permissions(accounts);
        const totals = await shop.reconcile(db.admin, paid);
        expect(totals).toEqual({ paid: 7, cents: 17500, stock: 10 });
        console.log(target, 'recovered', totals);
      });
    }
  } finally {
    await proxy.close();
  }
}

it('keeps one menu, SDK, session matrix and ledger across five deployments', async () => {
  const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
  if (!bin) throw new Error('Set SRIJIKA_TEST_POSTGRES_BIN to the PostgreSQL tools directory.');
  const results = fileURLToPath(new URL('../../../../test-results/', import.meta.url));
  await mkdir(results, { recursive: true });
  const images = await mkdtemp(join(results, 'restaurant-'));
  console.log('Restaurant screens', images);
  const work = await realpath(await mkdtemp(join(tmpdir(), 'sj-pilot-')));
  try {
    await withPostgres(work, bin, (db) => pilot(work, db, bin, images));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}, 1_200_000);
