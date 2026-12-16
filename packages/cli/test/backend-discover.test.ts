import { mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

const run = (...args: string[]) => runSrijikaCli(['backend', 'discover', ...args]);

it('requires an explicit read scope or an existing baseline and rejects implicit writes', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'discover-cli-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await expect(run(root)).rejects.toThrow(/schemas/);
  await expect(run(root, '--verify')).rejects.toThrow(/No reviewed/);
  await expect(run(root, '--verify', '--schemas', 'legacy')).rejects.toThrow(/alone/);
  await expect(run(root, '--schemas', 'legacy', '--adopt', 'a'.repeat(64))).rejects.toThrow(
    /--map/,
  );
  await expect(run(root, '--schemas', 'legacy', '--map', '../mapping.json')).rejects.toThrow(
    /relative/,
  );
  await expect(run(root, '--schemas', 'legacy', '--apply', 'yes')).rejects.toThrow(
    /Unknown option/,
  );
  await expect(run(root, '--schemas', 'legacy', '--adopt')).rejects.toThrow(/requires a value/);
  for (const schemas of [
    'legacy,legacy',
    'a,',
    'information_schema',
    'pg_catalog',
    'srijika_meta',
    'srijika_data',
  ])
    await expect(run(root, '--schemas', schemas)).rejects.toThrow(/schema/i);
  expect(await readdir(root)).toEqual([]);
});

it('does not echo mapping values, credentials or start project code during discovery', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'discover-input-')));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.stubEnv('DATABASE_URL', undefined);
  vi.stubEnv('MIGRATION_DATABASE_URL', 'postgres://unused:never-print@invalid.example/db');
  await writeFile(
    join(root, 'srijika.server.ts'),
    "throw new Error('Unexpected service execution');",
  );
  const path = join(root, 'selection.json');
  await writeFile(path, '{"secret":"never-print"}');
  const args = [root, '--schemas', 'legacy', '--json'];
  await expect(run(...args, '--map', 'selection.json')).rejects.toThrow(
    /^Expected version 1 with explicit resource, table and column mappings\.$/,
  );
  await writeFile(path, '{"secret":"never-print"');
  await expect(run(...args, '--map', 'selection.json')).rejects.toThrow(
    /^Expected valid JSON in the mapping or baseline file\.$/,
  );
  await expect(run(...args)).rejects.toThrow(
    /^Set the PostgreSQL connection URL for the selected database role\.$/,
  );
  expect(log).not.toHaveBeenCalled();
});
