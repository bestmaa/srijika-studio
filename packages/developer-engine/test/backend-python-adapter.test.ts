import { execFile } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { exportBackend } from '../src/backend/export.js';
import { generatePythonOrders } from './python-orders.js';

const python = process.env['SRIJIKA_TEST_PYTHON'] ?? '';
const wheels = process.env['SRIJIKA_TEST_PYTHON_ADAPTER'] === '1';
const starter = fileURLToPath(new URL('../../../examples/python-adapter/', import.meta.url));
const script = fileURLToPath(
  new URL('../../../tests/fixtures/backend/python-adapter/verify.py', import.meta.url),
);
const run = promisify(execFile);

it('checks the standalone starter without a generated service or installed framework', async () => {
  const report = await inspectBackendArchitecture(starter, 'python');
  expect(report.diagnostics).toEqual([]);
  expect(report.files.map((file) => file.path)).toContain('src/order_adapter/signals.py');
});

it.runIf(python)(
  'runs the public adapter suite without any third-party packages',
  async () => {
    const { root, output } = await generatePythonOrders();
    const isolated =
      'import sys, runpy; sys.path[:0]=sys.argv[2:]; runpy.run_path(sys.argv[1], run_name="__main__")';
    const result = await run(
      python,
      [
        '-I',
        '-B',
        '-S',
        '-W',
        'error',
        '-c',
        isolated,
        script,
        output,
        join(root, 'src'),
        join(starter, 'src'),
      ],
      { cwd: root, timeout: 20000 },
    );
    expect(result.stdout.trim()).toBe('Verified 1 host(s)');
  },
  30000,
);

async function install(work: string, output: string) {
  const service = join(work, 'service');
  const adapter = join(work, 'adapter');
  const environment = join(work, 'env');
  const interpreter =
    process.platform === 'win32'
      ? join(environment, 'Scripts', 'python.exe')
      : join(environment, 'bin', 'python');
  await Promise.all([
    cp(output, service, { recursive: true }),
    cp(starter, adapter, { recursive: true }),
    cp(script, join(work, 'verify.py')),
    run(python, ['-I', '-B', '-m', 'venv', environment], { cwd: work, timeout: 45000 }),
  ]);
  const pip = (...args: string[]) =>
    run(
      interpreter,
      [
        '-I',
        '-B',
        '-m',
        'pip',
        '--isolated',
        '--disable-pip-version-check',
        '--no-cache-dir',
        ...args,
      ],
      { cwd: work, timeout: 60000 },
    );
  await pip(
    'install',
    '--only-binary=:all:',
    'setuptools==80.10.2',
    'packaging==26.0',
    'wheel==0.46.3',
    'blinker==1.9.0',
  );
  await pip(
    'wheel',
    '--no-index',
    '--no-build-isolation',
    '--no-deps',
    '--wheel-dir',
    'wheels',
    service,
    adapter,
  );
  await pip(
    'install',
    '--no-index',
    '--find-links',
    'wheels',
    'srijika-example-adapter[signals]==0.1.0',
  );
  await pip('check');
  return interpreter;
}

it.runIf(wheels)(
  'builds independent wheels and swaps direct and Blinker hosts under one public contract',
  async () => {
    expect(python, 'Set SRIJIKA_TEST_PYTHON to a Python 3.11+ interpreter').not.toBe('');
    const { root, output } = await generatePythonOrders();
    const contract = () => exportBackend(root, undefined, { target: 'python', react: true });
    const before = await contract();
    const work = await mkdtemp(join(tmpdir(), 'python-adapter-'));
    onTestFinished(() => rm(work, { recursive: true, force: true }));
    const interpreter = await install(work, output);
    const result = await run(interpreter, ['-I', '-B', '-W', 'error', 'verify.py', 'installed'], {
      cwd: work,
      timeout: 25000,
    });
    expect(result.stdout.trim()).toBe('Verified 2 host(s)');
    expect((await contract()).revision).toBe(before.revision);
  },
  240000,
);
