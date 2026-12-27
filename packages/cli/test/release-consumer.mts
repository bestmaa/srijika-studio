import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  bundles,
  fromRegistry,
  root,
  verified,
  type Artifact,
} from '../../../scripts/release-artifacts.mts';
import { verifyExtension } from './guide-extension.mts';
import { verifyAdapter } from './guide-adapter.mts';
import { installCandidate } from './guide-install.mts';
import { verifyManaged } from './guide-managed.mts';
import { verifyManagedNative } from './guide-managed-native.mts';
import { verifyNative } from './guide-native.mts';
import { verifyUpgrade } from './guide-upgrade.mts';

function result(data: unknown) {
  assert(data && typeof data === 'object' && 'result' in data);
  return data.result;
}

async function commands(work: string, files: Artifact[]) {
  const modules = join(work, 'node_modules');
  for (const file of files) {
    const folder = join(modules, file.name);
    assert.equal(await realpath(folder), folder);
    const pkg = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as {
      name: string;
      version: string;
    };
    assert.equal(pkg.name, file.name);
    assert.equal(pkg.version, file.version);
  }
  const run = (name: string, ...args: string[]) =>
    execFileSync(process.execPath, [join(modules, '.bin', name), ...args], {
      cwd: work,
      env: { PATH: process.env['PATH'] },
      encoding: 'utf8',
      timeout: 30000,
    }).trim();
  for (const binary of ['srijika', 'create-srijika', 'srijika-native'])
    assert.equal(run(binary, '--version'), files[0]!.version);
  run('srijika-native', 'create', 'mobile');
  const profile = JSON.parse(await readFile(join(work, 'mobile/srijika.native.json'), 'utf8')) as {
    profile: string;
  };
  assert.equal(profile.profile, 'expo-go-v1');
  await inspect(
    work,
    'native-gateways',
    { typescript: 'ts', rust: 'rs', go: 'go' },
    'shipping_cents',
    'quote',
  );
  await inspect(work, 'python-gateway', { python: 'py' }, 'morning', 'summary');
  console.log('Verified four installed launchers and four ownership graphs.');
}

async function inspect(
  work: string,
  folder: string,
  extensions: Record<string, string>,
  field: string,
  action: string,
) {
  const client = new Client({ name: 'orders-check', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      join(work, 'node_modules/.bin/srijika-mcp'),
      '--project',
      join(root, 'examples', folder),
    ],
    cwd: work,
  });
  try {
    await client.connect(transport);
    for (const [target, extension] of Object.entries(extensions)) {
      const response = await client.callTool({
        name: 'srijika_context',
        arguments: { target, selector: 'orders/field/' + field, limit: 2, bytes: 4096 },
      });
      assert(!response.isError);
      const context = result(response.structuredContent) as { revision: string };
      assert.match(context.revision, /^[a-f0-9]{64}$/u);
      const data = await client.callTool({
        name: 'srijika_backend_inspect',
        arguments: {
          target,
          node: 'orders/operation/' + action,
          view: 'owner',
          revision: context.revision,
        },
      });
      assert(!data.isError);
      const value = result(data.structuredContent) as {
        backend: { target: string };
        owner: { location: { file: string } };
      };
      assert.equal(value.backend.target, target);
      assert.equal(
        value.owner.location.file,
        `src/features/orders/operations/${action}/${action}.${extension}`,
      );
    }
  } finally {
    await client.close();
  }
}

async function run(folder: string) {
  const mode = process.argv[2];
  assert(
    process.argv.length === 3 &&
      (mode === 'candidate' || mode === 'published' || mode === 'images'),
  );
  const checksum = process.env['SRIJIKA_RELEASE_SHA256'];
  if (mode === 'published')
    assert(checksum, 'Set SRIJIKA_RELEASE_SHA256 from the tested candidate');
  const files = await verified(bundles, checksum);
  let directory = bundles;
  if (mode === 'published') {
    directory = join(folder, 'registry');
    await mkdir(directory);
    await fromRegistry(files, directory);
  }
  const work = join(folder, 'project');
  await mkdir(work);
  const cli = await installCandidate(
    work,
    files.map((file) => join(directory, file.filename)),
  );
  const check = (command: string, ...args: string[]) =>
    execFileSync(command, args, {
      cwd: root,
      stdio: 'inherit',
      timeout: 35 * 60 * 1000,
      env: { ...process.env, SRIJIKA_RELEASE_CLI: cli },
    });
  if (mode === 'images') {
    check('bash', 'scripts/release-images.sh');
    return;
  }
  await commands(work, files);
  check(
    process.execPath,
    '--experimental-strip-types',
    'packages/cli/test/data-candidate.mts',
    work,
  );
  await verifyManaged(cli, join(work, 'managed'));
  await verifyAdapter(cli, join(work, 'adapter'));
  await verifyExtension(work);
  await verifyUpgrade(cli, join(work, 'upgrade'));
  await verifyNative(cli, join(work, 'native'));
  const managed = join(work, 'managed-native');
  await mkdir(managed);
  await verifyManagedNative(cli, managed);
  check(process.execPath, '--experimental-strip-types', 'tests/e2e/code-first-guides.ts');
  check(process.execPath, '--experimental-strip-types', 'tests/e2e/static-admin.ts');
  check(
    'pnpm',
    '--filter',
    '@srijika/developer-engine',
    'exec',
    'vitest',
    'run',
    '--config',
    'vitest.config.ts',
    '--mode',
    'restaurant',
    '--maxWorkers=1',
  );
  check(
    process.execPath,
    '--experimental-strip-types',
    'packages/cli/test/release-python.mts',
    join(folder, 'python'),
  );
  console.log('Verified', mode, 'distribution', files[0]!.version);
}
const temporary = await realpath(await mkdtemp(join(tmpdir(), 'sj-distribution-')));
try {
  await run(temporary);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
