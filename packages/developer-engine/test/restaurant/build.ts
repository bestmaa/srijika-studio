import { copyFile, mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as golang from '../go-operations.js';
import * as cargo from '../rust-operations.js';
import { workspace } from '../rust-identity.js';
import { artifacts } from '../rust-rollout.js';
import type { Database } from '../rust-rollout-postgres.js';
import { compileHono, launch } from './runtime.js';

export type Target = 'typescript' | 'go' | 'rust';
const source = fileURLToPath(new URL('../../../../examples/restaurant-pilot/', import.meta.url));
const features = ['meals', 'tabs', 'preparations', 'receipts', 'movements'];

export async function install(root: string) {
  await Promise.all(
    features.map(async (name) => {
      const folder = join('src/features', name);
      const file = join(folder, name + '.resource.ts');
      await mkdir(join(root, folder));
      await copyFile(join(source, file), join(root, file));
    }),
  );
}

export async function disposable(work: string, db: Database) {
  const {
    rows: [cluster],
  } = await db.admin.query<{ directory: string; port: string; clean: boolean }>(
    "SELECT current_setting('data_directory') AS directory, current_setting('port') AS port, " +
      "to_regnamespace('srijika_data') IS NULL AND to_regnamespace('srijika_meta') IS NULL AS clean",
  );
  if (
    !cluster?.clean ||
    cluster.directory !== join(work, 'pg') ||
    db.url !==
      'postgresql://postgres@/postgres?host=' +
        encodeURIComponent(cluster.directory) +
        '&port=' +
        cluster.port ||
    !/^postgresql:\/\/orders_runtime:[a-f0-9]{48}@127\.0\.0\.1:\d+\/postgres\?sslmode=disable$/u.test(
      db.runtime,
    ) ||
    new URL(db.runtime).port !== cluster.port
  )
    throw new Error('Use the fresh disposable restaurant cluster.');
}

export async function build(work: string, db: Database) {
  await disposable(work, db);
  const root = await mkdtemp(join(work, 'pilot-'));
  const [rust, go, typescript] = await Promise.all([
    cargo.prepare(root, install),
    golang.prepare(root, install),
    compileHono(root),
  ]);
  const api = await workspace(root, db.admin, db.url, rust, install);
  const { history, clientPath, migrations } = await artifacts(root, api, rust, go);
  if (migrations.length !== 1) throw new Error('Expected one shared restaurant migration.');
  await db.admin.query(await readFile(join(source, 'workflow.sql'), 'utf8'));
  const [goBinary, rustBinary] = await Promise.all([
    golang.release(go, root),
    cargo.release(rust, root),
  ]);
  // Reuse the same executable even when another test builds Orders into the shared Cargo target.
  const snapshot = join(root, 'pilot-rust');
  await copyFile(rustBinary, snapshot);
  const programs = { typescript, rust: snapshot, go: goBinary };
  return {
    api,
    go,
    rust,
    client: clientPath,
    start: (target: Target, origin: string) =>
      launch(programs[target], target, origin, api, db.runtime, history),
  };
}
