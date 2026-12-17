import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { installCandidate } from './guide-install.mts';
import { backend } from './guide-native.mts';
import { environment, example, exerciseHost } from './guide-python-host.mts';

const exec = promisify(execFile);
const repository = fileURLToPath(new URL('../../../', import.meta.url));
const api = 'apps/api';
const target = ['--target', 'python'];
const deps = ['uvicorn==0.58.0'];

async function interpreters(work: string) {
  const base = process.env['SRIJIKA_TEST_PYTHON'];
  const asgi = process.env['SRIJIKA_TEST_PYTHON_ASGI'];
  const fastapi = process.env['SRIJIKA_TEST_PYTHON_FASTAPI'];
  assert(
    base && asgi && fastapi && isAbsolute(asgi) && isAbsolute(fastapi),
    'Set SRIJIKA_TEST_PYTHON and absolute SRIJIKA_TEST_PYTHON_ASGI and SRIJIKA_TEST_PYTHON_FASTAPI interpreters. See BACKEND_PYTHON_PATHS.md.',
  );
  const venv = join(work, 'env');
  const plain = join(venv, 'bin/python');
  await exec(base === '1' ? 'python3' : base, ['-I', '-B', '-m', 'venv', '--without-pip', venv], {
    cwd: work,
    env: { PATH: process.env['PATH'] },
    timeout: 30000,
  });
  for (const [python, requirements] of [
    [plain, []],
    [asgi, deps],
    [fastapi, [...deps, 'fastapi==0.168.1']],
  ] as const) {
    const check = [
      'import sys, sqlite3',
      'from importlib.util import find_spec',
      'from importlib.metadata import version',
      'assert sys.version_info >= (3,11) and sys.prefix != sys.base_prefix',
      'assert sqlite3.sqlite_version_info >= (3,37)',
      'need = dict(pair.split("==") for pair in sys.argv[1:])',
      'for name in ("uvicorn", "fastapi"):',
      '    assert (version(name) == need[name] if name in need else find_spec(name) is None), name',
    ].join('\n');
    await exec(python, ['-I', '-B', '-c', check, ...requirements], {
      cwd: work,
      env: { PATH: '' },
      timeout: 10000,
    });
  }
  return { plain, asgi, fastapi };
}

async function existing(cli: string, work: string) {
  await mkdir(join(work, 'plain/src'), { recursive: true });
  await writeFile(
    join(work, 'plain/src/orders.py'),
    "from invoice_math import invoice\nraise RuntimeError('Inspection imported application code')\n",
  );
  const report = (await backend(cli, work, 'check', 'plain', ...target, '--architecture-only')) as {
    dependencies: { specifier: string; target: { kind: string } }[];
    diagnostics: unknown[];
  };
  assert.deepEqual(report.diagnostics, []);
  assert(
    report.dependencies.some((d) => d.specifier === 'invoice_math' && d.target.kind === 'external'),
  );
  assert.deepEqual(await readdir(join(work, 'plain')), ['src']);
}

async function create(cli: string, work: string, adapter: string) {
  const project = join(work, adapter);
  const mode = ['none', 'custom'].includes(adapter) ? 'managed' : 'hybrid';
  await backend(
    cli,
    work,
    'workspace',
    'create',
    adapter,
    ...target,
    '--mode',
    mode,
    '--adapter',
    adapter,
    '--database',
    'sqlite',
  );
  const path = join(project, api);
  const requirements = (await readdir(path)).includes('requirements.txt')
    ? (await readFile(join(path, 'requirements.txt'), 'utf8')).trim().split(/\r?\n/u)
    : [];
  assert.deepEqual(
    requirements,
    adapter === 'asgi' ? deps : adapter === 'fastapi' ? ['fastapi==0.168.1', ...deps] : [],
  );
  return project;
}

async function migrate(cli: string, project: string) {
  const plan = ['migrate', 'plan', api, ...target];
  const preview = (await backend(cli, project, ...plan, '--dry-run')) as {
    sql: string;
    warnings: unknown[];
  };
  assert.match(preview.sql, /CREATE TABLE "srijika_data_orders"/u);
  assert.deepEqual(preview.warnings, []);
  assert.deepEqual(await backend(cli, project, ...plan), preview);
  assert.equal(
    (await readFile(join(project, api, 'migrations/srijika/000001/sqlite.sql'), 'utf8')).trim(),
    preview.sql.trim(),
  );
  const applied = { applied: ['000001'], pending: [] };
  assert.deepEqual(await backend(cli, project, 'migrate', 'apply', api), applied);
  assert.deepEqual(await backend(cli, project, 'migrate', 'inspect', api), applied);
}

async function direct(cli: string, work: string, python: string) {
  for (const adapter of ['none', 'custom']) {
    const project = await create(cli, work, adapter);
    await migrate(cli, project);
    const root = join(project, api);
    const env = { ...environment(root), ORDERS_READ_TOKEN: randomUUID() };
    const { stdout } = await exec(python, ['-B', '-m', 'worker'], {
      cwd: root,
      env,
      timeout: 10000,
    });
    assert.match(stdout.trim(), /^200(?: |$)/u);
    if (adapter === 'custom') {
      const tests = [
        'import asyncio',
        'from order_adapter import Direct',
        'from srijika_service.adapter_test import run_adapter_conformance',
        'host = Direct()',
        'print(asyncio.run(run_adapter_conformance(host, host.send)))',
      ].join('\n');
      const response = await exec(python, ['-B', '-c', tests], {
        cwd: root,
        env: environment(root, join(repository, 'examples/python-adapter/src')),
        timeout: 15000,
      });
      assert.match(response.stdout, /rollback.*shutdown/u);
    }
  }
}

async function gateway(cli: string, work: string, python: string) {
  const root = join(work, 'report');
  await cp(join(repository, 'examples/python-gateway'), root, { recursive: true });
  const generate = ['generate', root, '--generator', 'python'];
  const { planId } = (await backend(cli, work, ...generate)) as { planId: string };
  assert.match(planId, /^[\da-f]{64}$/u);
  await backend(cli, work, ...generate, '--apply', planId);
  const output = join(root, '.srijika/generated/backend/python');
  const bin = join(root, 'bin'),
    pkg = join(bin, 'srijika_service');
  await mkdir(pkg, { recursive: true });
  await writeFile(join(pkg, '__init__.py'), '');
  await cp(join(output, 'srijika_service/_gateway_protocol.py'), join(pkg, 'gateway.py'));
  await cp(join(output, 'gateways.json'), join(bin, 'gateways.json'));
  await cp(join(root, 'worker.py'), join(bin, 'sales.py'));
  const id = randomUUID();
  const processResult = exec(python, ['-IBS', join(bin, 'sales.py')], {
    cwd: bin,
    env: { PATH: '' },
    timeout: 10000,
  });
  processResult.child.stdin?.end(
    JSON.stringify({ version: 1, id, gateway: 'sales', input: { morning: 125, evening: 75 } }) +
      '\n',
  );
  assert.deepEqual(JSON.parse((await processResult).stdout), {
    version: 1,
    id,
    output: { gross: 200 },
  });
}

async function switchHost(
  cli: string,
  work: string,
  python: Awaited<ReturnType<typeof interpreters>>,
) {
  const project = await create(cli, work, 'wsgi');
  const paths = [
    'packages/api-client/client.mjs',
    'packages/api-client/openapi.json',
    api + '/src/features/orders/operations/cancel/cancel.py',
    api + '/src/shared/access/access.py',
    api + '/src/features/orders/orders.resource.py',
  ];
  const read = (root: string) =>
    Promise.all(paths.map((file) => readFile(join(root, file), 'utf8')));
  const original = await read(project);
  const architecture = (await backend(
    cli,
    project,
    'check',
    api,
    '--architecture-only',
    ...target,
  )) as { diagnostics: unknown[] };
  assert.deepEqual(architecture.diagnostics, []);
  const report = (await backend(
    cli,
    project,
    'impact',
    '.',
    ...target,
    '--node',
    'orders/operation/cancel',
    '--direction',
    'upstream',
  )) as { items: { node: { id: string } }[] };
  assert(report.items.some(({ node }) => node.id === 'orders/implementation/cancel'));
  await migrate(cli, project);
  const first = await exerciseHost(project, python.plain);
  assert.match(first, /^[a-f0-9-]{36} cancelled 0$/u);
  for (const adapter of ['asgi', 'fastapi'] as const) {
    const alternative = await create(cli, work, adapter);
    assert.deepEqual(await read(alternative), original);
    const host = join(work, 'host-' + adapter);
    await mkdir(host);
    for (const file of ['application.py', 'server.py'])
      await cp(join(alternative, api, 'src', file), join(host, file));
    assert.equal(await exerciseHost(project, python[adapter], host), first.slice(0, -1) + '1');
    assert.deepEqual(await read(project), original);
  }
  assert.deepEqual(await backend(cli, project, 'migrate', 'plan', api, ...target, '--dry-run'), {
    id: null,
    sql: '',
    warnings: [],
  });
}

export async function verifyPythonPaths(cli: string, work: string): Promise<void> {
  assert(isAbsolute(cli) && isAbsolute(work));
  await mkdir(work);
  const docs = await readFile(join(repository, 'docs/BACKEND_PYTHON_PATHS.md'), 'utf8');
  assert(
    docs.replaceAll('\r\n', '\n').includes(example),
    'Update the Python host quickstart and the installed client check together.',
  );
  const python = await interpreters(work);
  await existing(cli, work);
  await direct(cli, work, python.plain);
  await gateway(cli, work, python.plain);
  await switchHost(cli, work, python);
  console.log(
    'Verified plain Python, direct and custom hosts, adapter conformance, independent worker and WSGI to ASGI to FastAPI with one client and database.',
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'python-paths-')));
  try {
    const cli = await installCandidate(root);
    await verifyPythonPaths(cli, join(root, 'python-paths'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
