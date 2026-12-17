import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { expected, hash } from '../../../scripts/release-artifacts.mts';

const names = ['@srijika/cli', '@srijika/mcp-server', 'create-srijika', '@srijika/native'];
const archives = names.map((name) => ({ ...expected(name, '0.12.0'), ...hash(name) }));

async function stage(root: string) {
  const bin = join(root, 'scripts');
  const folder = join(root, 'release-bundles/npm');
  await Promise.all([mkdir(bin), mkdir(folder, { recursive: true })]);
  for (const file of [
    'release-artifacts.mts',
    'publish-npm-packages.mjs',
    'native-npm-preview.mjs',
  ])
    await copyFile(new URL('../../../scripts/' + file, import.meta.url), join(bin, file));
  await Promise.all(
    archives.map(async (entry) => {
      const project = join(root, 'packages', entry.name.replace('@srijika/', ''));
      await mkdir(project, { recursive: true });
      await writeFile(
        join(project, 'package.json'),
        JSON.stringify({ name: entry.name, version: entry.version }),
      );
      await writeFile(join(folder, entry.filename), entry.name);
    }),
  );
  const manifest = JSON.stringify(archives);
  await writeFile(join(folder, 'artifacts.json'), manifest);
  return { bin, folder, digest: hash(manifest).sha256 };
}

// The child has an isolated search path containing only this recording executable.
const recorder = [
  '#!/bin/sh',
  'case "$1" in',
  '  view)',
  '    if [ "$2" = "@srijika/native@0.12.0" ]; then',
  '      printf \'["%s"]\\n\' "$EXISTING"',
  '      exit 0',
  '    fi',
  '    echo E404 >&2',
  '    exit 1 ;;',
  '  publish) echo "Recorded $*" ;;',
  '  *) exit 3 ;;',
  'esac',
  '',
].join('\n');

it.skipIf(process.platform === 'win32')(
  'preflights partial retries before publishing any exact archive',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'sj-publish-check-'));
    try {
      const { bin, folder, digest } = await stage(root);
      await writeFile(join(bin, 'npm'), recorder, { mode: 0o700, flag: 'wx' });
      const run = (existing: string, sha = digest) =>
        spawnSync(
          process.execPath,
          ['--experimental-strip-types', join(bin, 'publish-npm-packages.mjs')],
          {
            cwd: root,
            encoding: 'utf8',
            timeout: 15000,
            env: {
              PATH: bin,
              GITHUB_ACTIONS: 'true',
              SRIJIKA_RELEASE_SHA256: sha,
              NPM_CONFIG_PROVENANCE: 'true',
              EXISTING: existing,
            },
          },
        );
      const same = archives[3]!.integrity;
      const mismatch = run('stale');
      expect(mismatch.status).toBe(1);
      expect(mismatch.stdout).not.toContain('Recorded');
      expect(mismatch.stderr).toMatch(/Published package differs/);
      const wrong = run(same, hash('other').sha256);
      expect(wrong.status).toBe(1);
      expect(wrong.stdout).not.toContain('Recorded');
      const ok = run(same);
      expect(ok.status, ok.stderr).toBe(0);
      expect(ok.stdout).toContain('Skipping @srijika/native@0.12.0');
      const calls = ok.stdout.split('\n').filter((line) => line.startsWith('Recorded'));
      expect(calls).toEqual(
        archives
          .slice(0, 3)
          .map(
            (entry) =>
              'Recorded publish ' +
              join(folder, entry.filename) +
              ' --ignore-scripts --access public --provenance',
          ),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);
