// Run after building the CLI. The consumer sees only the packed exports and declared dependencies.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../', import.meta.url));
const fixtures = fileURLToPath(
  new URL('../../../tests/fixtures/backend/adapter/', import.meta.url),
);
const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-external-')));
const modules = join(root, 'node_modules');
const installed = join(modules, '@srijika/cli');

async function installPackedCLI() {
  execFileSync(
    'npm',
    ['pack', '--loglevel=error', '--offline', '--ignore-scripts', '--pack-destination', root],
    {
      cwd: cli,
      timeout: 60000,
    },
  );
  const archives = (await readdir(root)).filter((file) => file.endsWith('.tgz'));
  assert.equal(archives.length, 1);
  await mkdir(installed, { recursive: true });
  execFileSync('tar', ['-xzf', join(root, archives[0]!), '-C', installed, '--strip-components=1']);
  const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    bin: { srijika: string };
    dependencies: Record<string, string>;
  };
  assert.equal(manifest.name, '@srijika/cli');
  // Use the locked packages individually to avoid inheriting workspace-only imports.
  for (const name of [...Object.keys(manifest.dependencies), '@types/node']) {
    assert.ok(!name.startsWith('@srijika/'));
    const target = join(modules, name);
    await mkdir(dirname(target), { recursive: true });
    await symlink(await realpath(join(cli, 'node_modules', name)), target, 'dir');
  }
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { [manifest.name]: manifest.version },
    }),
  );
  return join(installed, manifest.bin.srijika);
}

function node(...args: string[]) {
  execFileSync(process.execPath, args, {
    cwd: root,
    timeout: 60000,
    stdio: 'inherit',
    env: { ...process.env, NODE_PATH: '' },
  });
}

async function checkWorkspaces(entry: string) {
  const args = [entry, 'backend', 'workspace', 'create'];
  const guided = execFileSync(process.execPath, [...args, 'custom', '--interactive'], {
    cwd: root,
    encoding: 'utf8',
    input: 'typescript\nhybrid\ncustom\nsqlite\nnone\ncustom\n',
    timeout: 30000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  assert.equal((JSON.parse(guided) as { root: string }).root, join(root, 'custom'));
  node(...args, 'direct', '--mode', 'hybrid', '--database', 'sqlite', '--adapter', 'none');
  for (const name of ['custom', 'direct']) {
    const api = join(name, 'apps/api');
    node(join(modules, 'typescript/bin/tsc'), '-p', api);
    node(entry, 'backend', 'migrate', 'plan', api);
    node(entry, 'backend', 'migrate', 'apply', api);
  }
  await copyFile(join(fixtures, 'workspace.ts.in'), join(root, 'workspace.ts'));
  node('--experimental-strip-types', 'workspace.ts');
  for (const language of ['go', 'rust']) {
    node(...args, language, '--target', language, '--apps', 'admin');
    const folder = join(root, language, 'apps/api');
    const content = await readdir(folder);
    assert.equal(content.includes('srijika.server.ts'), false);
    assert.ok(content.includes(language === 'go' ? 'go.mod' : 'Cargo.toml'));
    const out = join(folder, '.srijika/generated/backend', language + '-postgres', 'manifest.json');
    assert.ok((await readFile(out, 'utf8')).includes(language + '-postgres'));
  }
}

try {
  const entry = await installPackedCLI();
  await checkWorkspaces(entry);
  node(entry, 'backend', 'init', '.', '--database', 'sqlite');
  const feature = join(root, 'src/features/orders');
  await mkdir(feature);
  const example = fileURLToPath(new URL('../../../examples/node-http/', import.meta.url));
  const consumer = join(root, 'node-http');
  await mkdir(consumer);
  const files = (await readdir(example)).filter(
    (name) => name.endsWith('.ts') || name === 'tsconfig.json' || name === 'package.json',
  );
  await Promise.all([
    ...files.map((name) => copyFile(join(example, name), join(consumer, name))),
    copyFile(join(fixtures, 'scoped-cache.ts.in'), join(root, 'scoped-cache.ts')),
    copyFile(join(fixtures, 'job-queue.ts.in'), join(root, 'job-queue.ts')),
    copyFile(join(fixtures, 'switch-hosts.ts.in'), join(root, 'switch-hosts.ts')),
    copyFile(join(fixtures, 'srijika.server.ts.in'), join(root, 'srijika.server.ts')),
    copyFile(join(fixtures, 'orders.resource.ts'), join(feature, 'orders.resource.ts')),
    copyFile(join(fixtures, 'host.ts.in'), join(root, 'host.ts')),
    copyFile(join(fixtures, 'verify.ts.in'), join(root, 'verify.ts')),
    copyFile(join(fixtures, 'conformance.ts.in'), join(root, 'conformance.ts')),
  ]);
  node(join(modules, 'typescript/bin/tsc'), '-p', consumer);
  node(
    join(modules, 'typescript/bin/tsc'),
    '--ignoreConfig',
    '--noEmit',
    '--strict',
    '--exactOptionalPropertyTypes',
    '--noUncheckedIndexedAccess',
    '--erasableSyntaxOnly',
    '--verbatimModuleSyntax',
    '--allowImportingTsExtensions',
    '--module',
    'NodeNext',
    '--target',
    'ES2023',
    '--types',
    'node',
    'host.ts',
    'conformance.ts',
    'srijika.server.ts',
    'switch-hosts.ts',
    'job-queue.ts',
    'scoped-cache.ts',
    'src/features/orders/orders.resource.ts',
  );
  node(entry, 'backend', 'migrate', 'plan', '.');
  node(entry, 'backend', 'migrate', 'apply', '.');
  node('--experimental-strip-types', 'host.ts');
  node('--experimental-strip-types', 'conformance.ts');
  node('--experimental-strip-types', 'job-queue.ts');
  node('--experimental-strip-types', 'scoped-cache.ts');
  node('--experimental-strip-types', 'switch-hosts.ts', entry);
  console.log('Verified public adapter types, SQLite dispatch, field projection and conformance.');
} finally {
  await rm(root, { recursive: true, force: true });
}
