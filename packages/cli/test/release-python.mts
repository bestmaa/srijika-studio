import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { verifyPython } from './guide-python.mts';
import { verifyPythonPaths } from './guide-python-paths.mts';

const cli = process.env['SRIJIKA_RELEASE_CLI'];
const work = process.argv[2];
const base = process.env['SRIJIKA_RELEASE_PYTHON'] ?? 'python3';
assert(cli && isAbsolute(cli), 'Use the installed release CLI.');
assert(work && isAbsolute(work) && process.argv.length === 3, 'Supply a fresh release directory.');
assert(base === 'python3' || isAbsolute(base), 'Set SRIJIKA_RELEASE_PYTHON to an absolute path.');
assert(
  process.env['SRIJIKA_TEST_POSTGRES_BIN'],
  'Set SRIJIKA_TEST_POSTGRES_BIN for the Python pilot.',
);

function install(python: string, ...packages: string[]) {
  execFileSync(
    python,
    [
      '-I',
      '-B',
      '-m',
      'pip',
      '--isolated',
      '--disable-pip-version-check',
      '--no-cache-dir',
      '--no-input',
      'install',
      '--only-binary=:all:',
      ...packages,
    ],
    { stdio: 'inherit', timeout: 180000 },
  );
}

function environment(directory: string, ...extra: string[]) {
  execFileSync(base, ['-I', '-B', '-m', 'venv', directory], { stdio: 'inherit', timeout: 60000 });
  const python = join(directory, 'bin/python');
  install(python, 'uvicorn==0.58.0', ...extra);
  return python;
}

await mkdir(work);
await verifyPython(cli, join(work, 'interactive'));
const asgi = environment(join(work, 'asgi'));
process.env['SRIJIKA_TEST_PYTHON'] = base;
process.env['SRIJIKA_TEST_PYTHON_ASGI'] = asgi;
process.env['SRIJIKA_TEST_PYTHON_FASTAPI'] = environment(join(work, 'fastapi'), 'fastapi==0.168.1');
await verifyPythonPaths(cli, join(work, 'paths'));

install(asgi, 'psycopg[binary]==3.3.10', 'psycopg_pool==3.3.4');
const report = join(work, 'pilot.json');
execFileSync(
  'pnpm',
  [
    '--filter',
    '@srijika/developer-engine',
    'exec',
    'vitest',
    'run',
    '--config',
    'vitest.config.ts',
    '--mode',
    'restaurant-python',
    '--maxWorkers=1',
    '--no-cache',
    '--reporter=default',
    '--reporter=json',
    '--outputFile.json=' + report,
  ],
  {
    stdio: 'inherit',
    timeout: 300000,
    env: { ...process.env, SRIJIKA_TEST_PYTHON: asgi },
  },
);
const results = JSON.parse(await readFile(report, 'utf8')) as {
  testResults: { name: string; assertionResults: { status: string }[] }[];
};
const pilot = results.testResults.find(({ name }) =>
  name.endsWith('/restaurant/python.contract.ts'),
);
assert(
  pilot?.assertionResults.length &&
    pilot.assertionResults.every(({ status }) => status === 'passed'),
  'Python restaurant rehearsal failed, skipped or missing.',
);
