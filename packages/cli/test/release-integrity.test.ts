import { expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkExisting,
  checkPublished,
  expected,
  hash,
  verified,
  verifyBytes,
} from '../../../scripts/release-artifacts.mts';

const bytes = Buffer.from('reviewed bytes');
const cli = { ...expected('@srijika/cli', '0.12.0'), ...hash(bytes) };
const dist = {
  integrity: cli.integrity,
  tarball: 'https://registry.npmjs.org/@srijika/cli/-/cli-0.12.0.tgz',
};
const metadata = { name: cli.name, version: cli.version, dist };

it('checks registry identity, latest version, destination and downloaded bytes', () => {
  expect(checkPublished(cli, metadata)).toBe(dist.tarball);
  expect(() => verifyBytes(cli, bytes)).not.toThrow();
  expect(() => verifyBytes(cli, Buffer.from('changed'))).toThrow();
  for (const change of [
    { name: '@srijika/native' },
    { version: '0.11.0' },
    { dist: { ...dist, integrity: hash('stale').integrity } },
    { dist: { ...dist, tarball: 'https://example.invalid/other.tgz' } },
  ])
    expect(() => checkPublished(cli, { ...metadata, ...change })).toThrow();
  expect(() => expected('@srijika/cli', '1.0.0/../escape')).toThrow();
  expect(() => expected('other', '1.0.0')).toThrow();
});

it('requires all four exact archives in release order and a separate candidate digest', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'sj-release-'));
  try {
    const { version } = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string };
    const files = ['@srijika/cli', '@srijika/mcp-server', 'create-srijika', '@srijika/native'].map(
      (name) => ({ ...expected(name, version), ...hash(name) }),
    );
    const json = JSON.stringify(files);
    const digest = hash(json).sha256;
    const record = join(folder, 'artifacts.json');
    await writeFile(record, json);
    await expect(verified(folder, digest)).rejects.toThrow();
    await Promise.all(files.map((f) => writeFile(join(folder, f.filename), f.name)));
    expect(await verified(folder, digest)).toEqual(files);
    await expect(verified(folder, '')).rejects.toThrow();
    await expect(verified(folder, hash('other').sha256)).rejects.toThrow();
    await writeFile(join(folder, files[0]!.filename), 'other');
    await expect(verified(folder, digest)).rejects.toThrow(/checksums/);
    await writeFile(record, JSON.stringify([{ ...files[0], ...hash('other') }, ...files.slice(1)]));
    await expect(verified(folder, digest)).rejects.toThrow(/tested candidate/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

it('accepts one exact npm 11 or npm 12 integrity on retry and rejects partial mismatches', () => {
  for (const value of [cli.integrity, [cli.integrity]])
    expect(() => checkExisting(cli, JSON.stringify(value))).not.toThrow();
  for (const value of [
    null,
    [],
    [cli.integrity, cli.integrity],
    [hash('other').integrity],
    {},
    [[cli.integrity]],
  ])
    expect(() => checkExisting(cli, JSON.stringify(value))).toThrow(/differs/);
  expect(() => checkExisting(cli, 'invalid')).toThrow();
});
