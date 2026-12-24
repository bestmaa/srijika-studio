import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installCandidate } from './guide-install.mts';

export async function verifyExtension(root: string) {
  const cwd = join(root, 'extension');
  await mkdir(cwd);
  const inputs = ['provider.mts', 'check.mts'];
  for (const input of inputs)
    await copyFile(
      new URL('../../../tests/fixtures/extension/' + input + '.in', import.meta.url),
      join(cwd, input),
    );
  const node = (...args: string[]) =>
    execFileSync(process.execPath, args, {
      cwd,
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' },
    });
  node(
    join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
    '--ignoreConfig',
    '--noEmit',
    '--strict',
    '--exactOptionalPropertyTypes',
    '--noUncheckedIndexedAccess',
    '--module',
    'NodeNext',
    '--target',
    'ES2023',
    '--types',
    'node',
    ...inputs,
  );
  const run = (...args: string[]) => node('--experimental-strip-types', 'check.mts', ...args);
  assert.equal(run(), '');
  console.log('Verified extension v1 types, process transport and conformance.');
  if (process.env['SRIJIKA_EXTENSION_BENCHMARK'] !== '1') return;
  for (const mode of ['empty', 'discovery', 'active']) {
    const times: number[] = [];
    let bytes = 0;
    for (let i = 0; i < 11; i++) {
      const start = performance.now();
      const result = run(mode);
      times.push(performance.now() - start);
      bytes = Buffer.byteLength(result);
    }
    times.sort((a, b) => a - b);
    console.log({ mode, bytes, medianMs: times[5], maxMs: times[10] });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'extension-check-')));
  try {
    await installCandidate(root);
    await verifyExtension(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
