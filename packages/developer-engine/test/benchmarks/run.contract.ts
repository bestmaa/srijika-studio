import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { cpus, release, arch, totalmem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { it } from 'vitest';
import { withPostgres } from '../rust-postgres.js';
import { buildHosts, poolLimit } from './hosts.js';
import { prepareIsolated } from './isolated.js';
import { measure, plan } from './measure.js';
import { report } from './stats.js';

async function command(cmd: string, ...args: string[]) {
  return (await promisify(execFile)(cmd, args, { timeout: 10000 })).stdout.trim();
}

async function affinity() {
  const status = await readFile('/proc/self/status', 'utf8');
  const allowed = /^Cpus_allowed_list:\s+([\d,-]+)$/mu.exec(status)?.[1];
  const ids = allowed?.split(',').flatMap((pair) => {
    const [first = 0, last = first] = pair.split('-').map(Number);
    return Array.from({ length: last - first + 1 }, (_, i) => i + first);
  });
  if (!ids || ids.length < 2) throw new Error('Two Linux CPUs are required.');
  return ids.slice(-2).join(',');
}

it('compares equivalent services before collecting backend timings', async () => {
  const [cpuset, rust, go, bin] = await Promise.all([
    affinity(),
    command('rustc', '--version'),
    command('go', 'version'),
    process.env['SRIJIKA_TEST_POSTGRES_BIN'] || command('pg_config', '--bindir'),
  ]);
  const work = await realpath(await mkdtemp(join(tmpdir(), 'sj-bench-')));
  try {
    const api = await buildHosts(work);
    const suite = await prepareIsolated(work);
    try {
      await withPostgres(work, bin, async (db) => {
        const services = await api.setup(db);
        const { rows: settings } = await db.admin.query<{
          name: string;
          setting: string;
          unit: string | null;
        }>(
          "SELECT name,setting,unit FROM pg_settings WHERE name IN ('server_version','fsync','synchronous_commit','full_page_writes','max_connections','shared_buffers','work_mem','wal_level','track_activities') ORDER BY name",
        );
        const metadata = {
          linux: release(),
          arch: arch(),
          cpu: cpus()[0]?.model,
          logicalCpus: cpus().length,
          cpuset,
          memoryBytes: totalmem(),
          node: process.version,
          rust,
          go,
          settings,
          poolLimit,
          plan,
          builds: {
            rust: 'cargo build --release --locked',
            go: 'CGO_ENABLED=0 go build -mod=readonly -trimpath -ldflags="-s -w"',
            typescript: '--platform=node --target=node22 --bundle --format=esm',
          },
        };
        const { cold, trials } = await measure(services, suite, cpuset, db.admin);
        const { valid, csv } = report(trials, poolLimit);
        const root = fileURLToPath(new URL('../../../../test-results/', import.meta.url));
        await mkdir(root, { recursive: true });
        const dir = await mkdtemp(join(root, 'backend-benchmark-'));
        await Promise.all([
          writeFile(
            join(dir, 'metadata.json'),
            JSON.stringify({ ...metadata, valid, cold }, null, 2) + '\n',
          ),
          writeFile(
            join(dir, 'trials.jsonl'),
            trials.map((t) => JSON.stringify(t)).join('\n') + '\n',
          ),
          writeFile(join(dir, 'summary.csv'), csv),
        ]);
        console.log('Benchmark results', dir);
        if (!valid)
          throw new Error('Invalid benchmark. Check flagged rows before comparing results.');
      });
    } finally {
      await suite.close();
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}, 1_200_000);
