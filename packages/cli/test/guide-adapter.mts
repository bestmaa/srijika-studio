import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';

const guide = new URL('../../../docs/BACKEND_FRAMEWORK_CHOICE.md', import.meta.url);
const paths = [
  'src/shared/router/index.ts',
  'src/features/orders/operations/quote/handler.ts',
  'src/features/orders/public.ts',
  'try.ts',
  'adapter.ts',
  'check.ts',
];

function run(cwd: string, args: string[], status = 0) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    env: { PATH: process.env['PATH'] },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, result.stderr + result.stdout);
  return result.stdout.trim();
}

function inspect(cli: string, work: string, status = 0) {
  return JSON.parse(
    run(
      work,
      [cli, 'backend', 'check', '.', '--architecture-only', '--target', 'typescript', '--json'],
      status,
    ),
  ) as {
    diagnostics: { code: string; line: number }[];
    files: { path: string; owner: { root: string } }[];
    dependencies: { specifier: string; target: { kind: string } }[];
  };
}

async function checkBoundaries(cli: string, work: string) {
  const invalid = await mkdtemp(join(work, 'invalid-'));
  try {
    const features = join(invalid, 'src/features');
    await cp(join(work, 'src'), join(invalid, 'src'), { recursive: true });
    await mkdir(join(features, 'kitchen'));
    await writeFile(
      join(features, 'kitchen/public.ts'),
      "import '../orders/operations/quote/handler.ts';\n",
    );
    await writeFile(
      join(features, 'orders/long.ts'),
      Array.from({ length: 29 }, (_, n) => 'export const value' + n + ' = ' + n + ';').join('\n'),
    );
    const { diagnostics } = inspect(cli, invalid, 1);
    assert(diagnostics.some(({ code, line }) => code === 'backend/import' && line === 1));
    assert(diagnostics.some(({ code, line }) => code === 'backend/line-limit' && line === 29));
  } finally {
    await rm(invalid, { force: true, recursive: true });
  }
}

async function sources() {
  const markdown = (await readFile(guide, 'utf8')).replaceAll('\r\n', '\n');
  const snippets = [...markdown.matchAll(/^Save `([^`\n]+)`[^\n]*\n\n```ts\n([\s\S]*?)\n```$/gmu)];
  assert.deepEqual(
    snippets.map((snippet) => snippet[1]),
    paths,
  );
  return paths.map((path, index) => ({ path, source: snippets[index]![2]! + '\n' }));
}

function verifyRouter(cli: string, work: string) {
  const report = inspect(cli, work);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.files.length, 4);
  const operation = 'src/features/orders/operations/quote';
  const handler = report.files.find(({ path }) => path === operation + '/handler.ts');
  assert.equal(handler?.owner.root, operation);
  assert(
    report.dependencies.some((dep) => dep.specifier === 'radix3' && dep.target.kind === 'external'),
  );
  assert.equal(run(work, ['try.ts']), 'Quote verified');
}

function typecheck(work: string) {
  const compiler = join(dirname(work), 'node_modules/typescript/bin/tsc');
  const flags =
    '--noEmit --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes ' +
    '--module NodeNext --target ES2023 --types node --allowImportingTsExtensions';
  run(work, [compiler, ...flags.split(' '), 'try.ts', 'check.ts']);
}

function verifyContract(cli: string, work: string) {
  const report = inspect(cli, work);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.files.length, 6);
  const { cases } = JSON.parse(run(work, ['check.ts'])) as {
    cases: { id: string; status: string }[];
  };
  assert.deepEqual(
    cases
      .filter((c) => c.status === 'passed')
      .map((c) => c.id)
      .sort(),
    [
      'authentication',
      'denied-operation',
      'projection',
      'rollback',
      'routing',
      'sessions',
      'shutdown',
      'startup',
      'timeout',
    ],
  );
  assert.deepEqual(
    cases
      .filter((c) => c.status === 'unsupported')
      .map((c) => c.id)
      .sort(),
    ['cache', 'gateways', 'queues', 'storage'],
  );
}

export async function verifyAdapter(cli: string, work: string): Promise<void> {
  assert(isAbsolute(cli) && isAbsolute(work));
  assert.deepEqual(await readdir(work), []);
  await writeFile(
    join(work, 'package.json'),
    '{"name":"orders-router","private":true,"type":"module"}\n',
    { flag: 'wx' },
  );
  for (const { path, source } of await sources()) {
    const file = join(work, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source, { flag: 'wx' });
    if (path === 'try.ts') verifyRouter(cli, work);
  }
  typecheck(work);
  verifyContract(cli, work);
  await checkBoundaries(cli, work);
  console.log('Verified independent router, ownership checks and session adapter.');
}
