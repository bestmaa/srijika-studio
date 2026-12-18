import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { expected, fromRegistry, hash } from '../../../scripts/release-artifacts.mts';

const cli = { ...expected('@srijika/cli', '0.12.0'), ...hash('cli') };
const launcher = { ...expected('create-srijika', '0.12.0'), ...hash('launcher') };
const registry = 'https://registry.npmjs.org/';
const launcherTag = registry + 'create-srijika/latest';
const launcherUrl = registry + 'create-srijika/-/create-srijika-0.12.0.tgz';
const latest = registry + '@srijika/cli/latest';
const tarball = registry + '@srijika/cli/-/cli-0.12.0.tgz';
const dist = { integrity: cli.integrity, tarball };
const published = { name: cli.name, version: cli.version, dist };
const older = {
  name: cli.name,
  version: '0.9.0',
  dist: { integrity: hash('previous').integrity, tarball: tarball.replace('0.12.0', '0.9.0') },
};
const missing = () => new Response(null, { status: 404 });

async function offline(reply: (url: string, time: number) => Response) {
  const folder = await mkdtemp(join(tmpdir(), 'sj-registry-'));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  vi.stubGlobal('fetch', () => {
    throw new Error('Unexpected network request');
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  let time = 0;
  const requests: string[] = [];
  const fetch: typeof globalThis.fetch = (url, init) => {
    expect(init?.redirect).toBe('error');
    if (typeof url !== 'string') throw new Error('Expected a registry URL');
    requests.push(url);
    if (url === launcherTag)
      return Promise.resolve(
        Response.json({
          name: launcher.name,
          version: launcher.version,
          dist: { integrity: launcher.integrity, tarball: launcherUrl },
        }),
      );
    if (url === launcherUrl) return Promise.resolve(new Response('launcher'));
    return Promise.resolve(reply(url, time));
  };
  const sleep = (ms: number) => {
    time += ms;
    if (ms <= 0 || time > 600_000) throw new Error('Wait exceeded its budget');
    return Promise.resolve();
  };
  return { folder, requests, log, options: { fetch, sleep, now: () => time } };
}

it('waits only for missing or older packages and verifies each download', async () => {
  const { folder, requests, log, options } = await offline((url, time) => {
    if (url === latest) {
      if (time === 0) return missing();
      return Response.json(time === 15_000 ? older : published);
    }
    if (url === tarball) return time === 30_000 ? missing() : new Response('cli');
    throw new Error('Unexpected URL: ' + url);
  });
  await fromRegistry([cli, launcher], folder, options);
  expect(requests.filter((url) => url.includes('create-srijika'))).toEqual([
    launcherTag,
    launcherUrl,
  ]);
  expect(requests.filter((url) => url.includes('@srijika/cli'))).toEqual([
    latest,
    latest,
    latest,
    tarball,
    latest,
    tarball,
  ]);
  expect(options.now()).toBe(45_000);
  const messages = JSON.stringify(log.mock.calls);
  expect(messages).toContain(cli.name + '@' + cli.version);
  expect(messages).toContain('15s');
  expect(messages).not.toContain(launcher.name);
  expect(messages).not.toContain('https:');
  expect(await readFile(join(folder, launcher.filename), 'utf8')).toBe('launcher');
  expect(await readFile(join(folder, cli.filename), 'utf8')).toBe('cli');
});

it('stops when the registry keeps returning an older release', async () => {
  const { folder, requests, options } = await offline(() => Response.json(older));
  await expect(fromRegistry([launcher, cli], folder, options)).rejects.toThrow(/timed out/i);
  expect(requests.filter((url) => url === latest)).toHaveLength(40);
  expect(options.now()).toBe(600_000);
  expect(await readdir(folder)).toEqual([]);
});

it.each([
  [
    'newer tag',
    {
      ...published,
      version: '0.13.0',
      dist: {
        integrity: hash('newer').integrity,
        tarball: tarball.replace('0.12.0', '0.13.0'),
      },
    },
  ],
  ['wrong name on older tag', { ...older, name: launcher.name }],
  ['malformed version', { ...older, version: '0.9' }],
  ['wrong tag name', { ...published, name: launcher.name }],
  ['malformed earlier integrity', { ...older, dist: { ...older.dist, integrity: 'invalid' } }],
  ['inconsistent earlier URL', { ...older, dist }],
  ['wrong integrity', { ...published, dist: { ...dist, integrity: older.dist.integrity } }],
  [
    'unexpected URL',
    { ...published, dist: { ...dist, tarball: 'https://example.invalid/cli.tgz' } },
  ],
] as const)('rejects %s without retrying or following the tarball URL', async (_, metadata) => {
  const { folder, requests, options } = await offline(() => Response.json(metadata));
  await expect(fromRegistry([cli], folder, options)).rejects.toThrow();
  expect(requests).toEqual([latest]);
  expect(options.now()).toBe(0);
  expect(await readdir(folder)).toEqual([]);
});

it.each([200, 403, 503])(
  'rejects an invalid archive response (%i) without retrying',
  async (status) => {
    const { folder, requests, options } = await offline((url) =>
      url === latest ? Response.json(published) : new Response('wrong bytes', { status }),
    );
    await expect(fromRegistry([cli], folder, options)).rejects.toThrow();
    expect(requests).toEqual([latest, tarball]);
    expect(options.now()).toBe(0);
    expect(await readdir(folder)).toEqual([]);
  },
);

it('includes request time in the shared deadline and clips the last wait', async () => {
  const { folder, requests, options } = await offline(() => missing());
  const sleep = vi.fn(options.sleep);
  const now = () => options.now() + (requests.length ? 599_999 : 0);
  await expect(fromRegistry([cli], folder, { ...options, sleep, now })).rejects.toThrow(
    /timed out/i,
  );
  expect(requests).toEqual([latest]);
  expect(sleep).toHaveBeenCalledExactlyOnceWith(1);
  expect(await readdir(folder)).toEqual([]);
});
