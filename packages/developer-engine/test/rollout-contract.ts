import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import {
  planBackendMigration,
  readMigrations,
  verifyBackendRuntime,
} from '../src/backend/migrations.js';
import { cancelled } from './compatibility/orders.js';
import { amend, baseline, parity, retry, type State } from './rollout-requests.js';
import { refused } from './rust-candidate.js';
import { workspace } from './rust-identity.js';
import { prepare, release, tokens } from './rust-operations.js';
import { withPostgres } from './rust-postgres.js';
import { artifacts, withHono, withNative, type Rollout } from './rust-rollout.js';
import { drain, restored, snapshot, type Database } from './rust-rollout-postgres.js';

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

async function rejectCandidate(config: Rollout, language: 'rust' | 'go') {
  // A valid manifest for the wrong release must fail before the listener opens.
  const history = join(config.work, 'unapproved.json');
  await writeFile(history, JSON.stringify([['000001', '0'.repeat(64)]]), { flag: 'wx' });
  await refused(
    {
      language,
      binary: config.binary,
      work: join(config.work, 'empty'),
      url: config.runtime,
      token: config.tokens.readerToken,
      history,
    },
    ['--port', '0', '--managed', config.api],
  );
}

async function reconcile(bin: string, db: Database, backup: Snapshot, state: State, done = false) {
  const rows = await db.admin.query('SELECT * FROM srijika_data.orders ORDER BY note');
  expect(rows.rows).toEqual(
    [state.alpha, done ? cancelled(state.beta) : state.beta].map((row) => ({
      ...row,
      internal_note: 'staff only',
    })),
  );
  const after = await snapshot(bin, db);
  expect(after.summaries['orders']?.count).toBe(2);
  expect(after).toEqual({
    ...backup,
    summaries: { ...backup.summaries, orders: after.summaries['orders'] },
  });
  return after;
}

async function switchRelease(
  bin: string,
  copy: Database,
  backup: Snapshot,
  state: State,
  config: Rollout,
  priorRust?: string,
) {
  expect(await snapshot(bin, copy)).toEqual(backup);
  await withHono(config, (origin) => parity(origin, state));
  const previous = async (origin: string) => {
    await parity(origin, state);
    const before = await amend(origin, state, 'Beta staged');
    const staged = await reconcile(bin, copy, backup, before);
    await rejectCandidate(config, priorRust ? 'go' : 'rust');
    await parity(origin, before);
    expect(await snapshot(bin, copy)).toEqual(staged);

    // Fail a live request after a committed edit. Roll back the runtime, keeping the edit.
    const canary = await withNative(config, async (next) => {
      await parity(next, before);
      const edited = await amend(next, before, 'Beta canary');
      const saved = await reconcile(bin, copy, backup, edited);
      await expect(
        edited.sdkClient.orders.cancel({ id: edited.beta.id, input: { grams: -1 } }),
      ).rejects.toMatchObject({ status: 502, message: 'Gateway worker stopped.' });
      return { edited, saved };
    });
    await parity(origin, canary.edited);
    expect(await reconcile(bin, copy, backup, canary.edited)).toEqual(canary.saved);

    const changed = await withNative(config, async (next, stop) => {
      await parity(next, canary.edited);
      const current = await amend(next, canary.edited, 'Beta approved');
      await reconcile(bin, copy, backup, current);
      await drain(copy.admin, next, stop, current.sdkClient.orders, current.beta);
      return current;
    });
    const committed = await reconcile(bin, copy, backup, changed, true);
    await retry(origin, changed);
    expect(await snapshot(bin, copy)).toEqual(committed);
    return { changed, committed };
  };
  const { changed, committed } = priorRust
    ? await withNative({ ...config, binary: priorRust }, previous)
    : await withHono(config, previous);
  await withHono(config, (origin) => retry(origin, changed));
  expect(await reconcile(bin, copy, backup, changed, true)).toEqual(committed);
  expect((await verifyBackendRuntime(config.api, 'typescript', copy.runtime)).verified).toBe(true);
}

export async function verifyRollout(
  bin: string,
  go?: { prepare: typeof prepare; release: typeof release },
) {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'orders-rollout-')));
  try {
    await mkdir(join(work, 'empty'));
    const example = await prepare(work);
    const rust = await release(example, work);
    const target = go ? await go.prepare(work) : undefined;
    const binary = go && target ? await go.release(target, work) : rust;
    await withPostgres(work, bin, async (source) => {
      const api = await workspace(work, source.admin, source.url, example);
      const { sdk, history, migrations } = await artifacts(work, api, example, target);
      const config = { work, api, binary, history, runtime: source.runtime, tokens: tokens() };
      const blank = await snapshot(bin, source);
      expect(blank.history).toEqual(migrations.map(({ id, checksum }) => ({ id, checksum })));
      await restored(bin, work, source, 'clean', async (clean) => {
        expect(await snapshot(bin, clean)).toEqual(blank);
        const fresh = { ...config, runtime: clean.runtime };
        const native = await withNative(fresh, async (origin) => {
          const initial = await baseline(origin, fresh, sdk);
          await parity(origin, initial);
          return initial;
        });
        const populated = await snapshot(bin, clean);
        expect(populated).toMatchObject({ schema: blank.schema, history: blank.history });
        if (go) await withNative({ ...fresh, binary: rust }, (origin) => parity(origin, native));
        await withHono(fresh, (origin) => parity(origin, native));
        expect(await snapshot(bin, clean)).toEqual(populated);
      });

      const state = await withHono(config, async (origin) => {
        const initial = await baseline(origin, config, sdk);
        await parity(origin, initial);
        return initial;
      });
      await source.admin.query("UPDATE srijika_data.orders SET internal_note='staff only'");
      const backup = await snapshot(bin, source);
      expect(backup).toMatchObject({
        schema: blank.schema,
        history: blank.history,
        summaries: { orders: { count: 2 }, accounts: { count: 2 }, sessions: { count: 2 } },
      });
      await restored(bin, work, source, 'staging', (copy) =>
        switchRelease(
          bin,
          copy,
          backup,
          state,
          { ...config, runtime: copy.runtime },
          go ? rust : undefined,
        ),
      );
      expect(await snapshot(bin, source)).toEqual(backup);
      expect(await readMigrations(api)).toEqual(migrations);
      expect((await planBackendMigration(api, { dryRun: true })).id).toBeNull();
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
