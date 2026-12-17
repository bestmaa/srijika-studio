import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { cpus, release, totalmem, tmpdir, arch } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { it } from 'vitest';
import { withPostgres } from '../rust-postgres.js';
import { affinity, command, postgresSettings } from './environment.js';
import { poolLimit, provision } from './hosts.js';
import { projects } from './python-project.js';
import { measurePython, profilePlan } from './python-measure.js';
import { report } from './stats.js';

const tools = `import sys, json, platform, importlib.metadata as meta
packages = ["psycopg", "psycopg-pool", "uvicorn", "h11"]
print(json.dumps({"version":platform.python_version(),"implementation":sys.implementation.name,
 "packages":{p:meta.version(p) for p in packages}}))`;

it('checks Python dispatch, network and worker responses before measurement', async () => {
  const python = process.env['SRIJIKA_TEST_PYTHON'];
  if (!python || !isAbsolute(python))
    throw new Error('Supply an absolute Python interpreter in SRIJIKA_TEST_PYTHON.');
  const [cpuset, bin, version] = await Promise.all([
    affinity(),
    process.env['SRIJIKA_TEST_POSTGRES_BIN'] || command('pg_config', '--bindir'),
    promisify(execFile)(python, ['-I', '-B', '-c', tools], { env: { PATH: '' }, timeout: 10000 }),
  ]);
  const interpreter: unknown = JSON.parse(version.stdout);
  const work = await realpath(await mkdtemp(join(tmpdir(), 'sj-py-bench-')));
  try {
    const project = await projects(work, python);
    await withPostgres(work, bin, async (db) => {
      await provision(work, project.api, db);
      const settings = await postgresSettings(db.admin);
      const plan = profilePlan(process.env['SRIJIKA_BENCH_SMOKE'] === '1');
      const { phases, coldStarts } = await measurePython(
        project,
        plan,
        cpuset,
        db.admin,
        db.runtime,
      );
      const cold = report(phases.cold, poolLimit),
        warm = report(phases.warm, poolLimit);
      const expected = plan.orders.flat().length * plan.levels.length;
      const valid =
        cold.valid &&
        warm.valid &&
        phases.cold.length === expected &&
        phases.warm.length === expected;
      const meta = {
        interpreter,
        linux: release(),
        arch: arch(),
        cpu: cpus()[0]?.model,
        logicalCpus: cpus().length,
        cpuset,
        memoryBytes: totalmem(),
        node: process.version,
        settings,
        poolLimit,
        processesPerTarget: 1,
        valid,
        plan,
        coldStarts,
      };
      const base = fileURLToPath(new URL('../../../../test-results/', import.meta.url));
      await mkdir(base, { recursive: true });
      const dir = await mkdtemp(join(base, 'python-benchmark-'));
      await Promise.all([
        writeFile(join(dir, 'metadata.json'), JSON.stringify(meta, null, 2) + '\n'),
        writeFile(join(dir, 'first.csv'), cold.csv),
        writeFile(join(dir, 'warm.csv'), warm.csv),
        writeFile(
          join(dir, 'trials.jsonl'),
          Object.entries(phases)
            .flatMap(([phase, rows]) => rows.map((row) => JSON.stringify({ phase, ...row })))
            .join('\n') + '\n',
        ),
      ]);
      console.log('Python benchmark results', dir);
      if (!valid)
        throw new Error(
          'Invalid Python measurements. Inspect incomplete or flagged rows before comparison.',
        );
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}, 1200000);
