import { execFile } from 'node:child_process';
import { cp, chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { deliver } from '../../../examples/python-gateway/delivery.ts';
import { publish, type Report } from '../../../examples/python-gateway/publish.ts';
import { summary } from '../../../examples/python-gateway/src/features/orders/operations/summary/summary.ts';
import { local, operator } from '../../../examples/python-gateway/src/shared/access/index.ts';
import { startBackendAdapter, type AdapterContext } from '../src/backend/adapter.js';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { initializeBackend } from '../src/backend/database.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { pythonGenerator } from '../src/backend/python-generator.js';
import { inspectPythonTypes } from '../src/backend/python-types.js';
import { createWorker, openQueue } from '../src/backend/queue.js';

const example = fileURLToPath(new URL('../../../examples/python-gateway/', import.meta.url));
const checker = fileURLToPath(new URL('../node_modules/pyright/index.js', import.meta.url));
const python = process.env['SRIJIKA_TEST_PYTHON'] ?? '';
const enabled = !!python && process.platform !== 'win32';
const exec = promisify(execFile);

async function build(probe = false) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sales-gateway-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await cp(example, root, { recursive: true });
  if (probe) {
    await writeFile(join(root, 'worker.py'), '\n(base / "started").touch()\n', { flag: 'a' });
  }
  const plan = await planBackendGeneration(root, pythonGenerator);
  await applyBackendGeneration(root, plan.planId, pythonGenerator);
  const output = join(root, plan.directory);
  return { root, output };
}

async function executable(root: string, output: string) {
  const interpreter = (
    await exec(python, ['-I', '-S', '-B', '-c', 'import sys;print(sys.executable)'])
  ).stdout.trim();
  const host = join(root, 'bin');
  const program = join(host, 'sales');
  await mkdir(join(host, 'srijika_service'), { recursive: true });
  await writeFile(join(host, 'srijika_service', '__init__.py'), '');
  await cp(join(output, 'gateways.json'), join(host, 'gateways.json'));
  await cp(
    join(output, 'srijika_service', '_gateway_protocol.py'),
    join(host, 'srijika_service', 'gateway.py'),
  );
  await writeFile(
    program,
    '#!' + interpreter + ' -IBS\n' + (await readFile(join(root, 'worker.py'), 'utf8')),
  );
  await chmod(program, 0o700);
}

it('generates a portable gateway contract and type-checks the worker without starting it', async () => {
  const { root, output } = await build(true);
  const file = await readFile(join(output, 'gateways.json'), 'utf8');
  expect(file).toContain('"orders.summary"');
  expect(file).not.toContain('manifest');
  expect(file).not.toContain('http://');
  expect((await inspectBackendArchitecture(root, 'python')).diagnostics).toEqual([]);
  expect((await inspectPythonTypes(root, checker)).diagnostics).toEqual([]);
  await expect(readFile(join(root, 'started'))).rejects.toMatchObject({ code: 'ENOENT' });
}, 60000);

async function queued(context: AdapterContext, root: string) {
  const jobs = await openQueue<Report>({
    path: join(root, 'jobs.sqlite'),
    concurrency: 1,
    leaseMs: 30_000,
  });
  const run = deliver(context, 'Bearer demo');
  let sent = 0;
  const worker = createWorker(
    jobs,
    async (job, signal) => {
      await run(job, signal);
      if (++sent === 1) throw new Error('Acknowledgement lost.');
    },
    { retryMs: 0 },
  );
  try {
    const insert = 'INSERT INTO srijika_data_orders (id, morning, evening) VALUES ($1, 3500, 6100)';
    const id = 'f924439b-a09e-4f44-a7a0-aa8770c5c34f';
    await expect(
      context.transaction(async (db) => {
        await db.query(insert, [id]);
        throw new Error('Rollback.');
      }),
    ).rejects.toThrow('Rollback.');
    const until = Date.now() + 60_000;
    await publish(context, jobs, until);
    expect(await jobs.status(id)).toBeNull();
    await context.transaction(async (db) => {
      await db.query(insert, [id]);
      await db.query('CREATE TABLE effects (id TEXT PRIMARY KEY)');
      await db.query(
        'CREATE TRIGGER once_only AFTER UPDATE OF gross ON srijika_data_orders BEGIN INSERT INTO effects VALUES(NEW.id); END',
      );
    });
    await publish(context, jobs, until);
    await publish(context, jobs, until);
    expect(await jobs.status(id)).toBe('pending');
    expect(await worker.runOne()).toBe(true);
    expect(await jobs.status(id)).toBe('pending');
    expect(await worker.runOne()).toBe(true);
    expect(await jobs.status(id)).toBe('done');
    expect(await worker.runOne()).toBe(false);
    expect(sent).toBe(2);
    const { rows } = await context.transaction((db) =>
      db.query('SELECT gross FROM srijika_data_orders JOIN effects USING(id)'),
    );
    expect(rows).toEqual([{ gross: 9600 }]);
  } finally {
    await worker.stop();
    await jobs.close();
  }
}

it.runIf(enabled)(
  'retries the Python worker through a real TypeScript action only after a committed order',
  async () => {
    const { root, output } = await build();
    await executable(root, output);
    await initializeBackend(root, 'sqlite');
    await planBackendMigration(root);
    await runBackendMigrations(root, 'apply');
    const key = process.platform + '-' + process.arch;
    const bindings = {
      authenticate: local,
      providers: { local },
      policies: { operator },
      actions: { summary },
      gateways: {
        sales: { executables: { [key]: 'bin/sales' } },
        fees: { url: 'http://127.0.0.1:1/fees' },
      },
    };
    let context: AdapterContext | undefined;
    const server = await startBackendAdapter(root, bindings, {
      version: 1,
      capabilities: ['gateways', 'queues'],
      start(c) {
        context = c;
        return Promise.resolve();
      },
      close() {
        return Promise.resolve();
      },
    });
    try {
      if (!context) throw new Error('Missing service context.');
      await queued(context, root);
    } finally {
      await server.close();
    }
  },
  30000,
);

it.runIf(enabled)(
  'calls an HTTP service and bounded native workers from the generated service',
  async () => {
    const { root, output } = await build();
    await executable(root, output);
    const file = fileURLToPath(new URL('./python-gateways.py', import.meta.url));
    const loader =
      'import runpy,sys;sys.path[:0]=sys.argv[2:];runpy.run_path(sys.argv[1],run_name="__main__")';
    const { stdout, stderr } = await exec(
      python,
      ['-IBS', '-W', 'error', '-c', loader, file, output, join(root, 'src'), root],
      {
        cwd: root,
        env: { PATH: process.env['PATH'], DATABASE_URL: 'private-test-value' },
        timeout: 20000,
      },
    );
    expect(stdout).toContain('200 ');
    expect(stdout).toContain("'gross': 9600");
    expect(stdout).toContain("'fee': 96");
    expect(stderr).toBe('');
  },
  30000,
);
