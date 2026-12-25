import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseSrijikaArguments } from '../../packages/cli/src/arguments';
import { runWorkspaceDev } from '../../packages/cli/src/workspace-dev';

let root: string, port: number;
const file = (path: string, body: string) => writeFile(join(root, path), body);
const commands = (value: unknown) =>
  file('srijika.dev.json', JSON.stringify({ version: 1, commands: value }));
const appCommand = { argv: ['node', 'client.mjs', 'one literal argument'] };
const serverCommand = () => ({
  argv: ['node', 'server.mjs', String(port)],
  readyPort: port,
  timeoutMs: 5000,
});

async function listen() {
  const service = createServer((socket) => socket.end());
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  const address = service.address();
  if (!address || typeof address === 'string') throw new Error('Expected a local port.');
  port = address.port;
  return service;
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'workspace-dev-')));
  const probe = await listen();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  for (const dir of ['api', 'web', 'worker']) await mkdir(join(root, dir));
  await file('api/srijika.rust.json', '{"version":1}');
  await file('web/srijika.config.json', '{"sourceOfTruth":"tsx","entry":"src/Home.ui.tsx"}');
  await file('worker/package.json', '{"name":"local-worker"}');
  await file(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'api', root: 'api', kind: 'api' },
        { id: 'web', root: 'web', kind: 'react', dependsOn: ['api'] },
        { id: 'worker', root: 'worker', kind: 'package' },
      ],
    }),
  );
  await commands({
    web: appCommand,
    api: serverCommand(),
    worker: { argv: ['node', 'missing.mjs'] },
  });
  await file(
    'api/server.mjs',
    `
    import {createServer} from 'node:net';
    import {writeFileSync} from 'node:fs';
    const server=createServer(socket=>socket.end());
    server.listen(Number(process.argv[2]),'127.0.0.1',()=>{
      writeFileSync('server.pid',String(process.pid));
    });
    setTimeout(()=>process.exit(6),10000).unref();
  `,
  );
  await file(
    'web/client.mjs',
    `
    import {readFileSync,writeFileSync} from 'node:fs';
    const pid=Number(readFileSync('../api/server.pid','utf8'));
    process.kill(pid,0);
    writeFileSync('ran',process.argv[2]);
  `,
  );
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function invoke(...flags: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const code = await runWorkspaceDev(
      parseSrijikaArguments(['dev', root, '--json', ...flags], 'workspace'),
    );
    const data = JSON.parse(String(log.mock.lastCall?.[0])) as {
      planId: string;
      steps: { id: string }[];
      app?: string;
      status?: string;
      message?: string;
    };
    return { code, ...data };
  } finally {
    log.mockRestore();
  }
}

const select = ['--app', 'web'];
async function preview() {
  const result = await invoke(...select);
  expect(result.code).toBe(0);
  expect(result.planId).toMatch(/^[a-f0-9]{64}$/);
  expect(result.steps.map((step) => step.id)).toEqual(['api', 'web']);
  return result.planId;
}

it('reviews only selected applications with dependencies, without launching or trusting stale sources', async () => {
  const id = await preview();
  await expect(readFile(join(root, 'api/server.pid'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(invoke('--apply', id)).rejects.toThrow(/Stale/);
  await file('web/client.mjs', 'process.exit(1)');
  await expect(invoke(...select, '--apply', id)).rejects.toThrow(/Stale/);
  await expect(readFile(join(root, 'api/server.pid'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('does not start a consumer whose sources changed while waiting for readiness', async () => {
  await file(
    'api/server.mjs',
    `
    import {createServer} from 'node:net';
    import {existsSync,writeFileSync} from 'node:fs';
    writeFileSync('server.pid',String(process.pid));
    const timer=setInterval(()=>{
      if (!existsSync('ready')) return;
      clearInterval(timer);
      createServer(socket=>socket.end()).listen(Number(process.argv[2]),'127.0.0.1');
    },30);
  `,
  );
  const id = await preview();
  const apply = invoke(...select, '--apply', id);
  const pid = await vi.waitFor(
    async () => {
      const current = Number(await readFile(join(root, 'api/server.pid'), 'utf8'));
      expect(current).toBeGreaterThan(1);
      return current;
    },
    { timeout: 5000 },
  );
  await file(
    'web/client.mjs',
    "import {writeFileSync} from 'node:fs';writeFileSync('ran','changed');",
  );
  await file('api/ready', '');
  expect(await apply).toMatchObject({
    code: 1,
    status: 'failed',
    app: 'web',
    message: 'Development inputs changed or could not be verified. Preview again.',
  });
  await expect(readFile(join(root, 'web/ran'))).rejects.toMatchObject({ code: 'ENOENT' });
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 3000 });
}, 15000);

it.each([0, 7])(
  'waits for a dependency, passes literal arguments and stops siblings on exit %i',
  async (code) => {
    if (code) await file('web/client.mjs', 'process.exit(7)');
    const original = process.listenerCount('SIGTERM');
    const id = await preview();
    const result = await invoke(...select, '--apply', id);
    expect(result).toMatchObject({
      code: code === 0 ? 0 : 1,
      status: code === 0 ? 'exited' : 'failed',
      app: 'web',
    });
    expect(process.listenerCount('SIGTERM')).toBe(original);
    if (!code) expect(await readFile(join(root, 'web/ran'), 'utf8')).toBe('one literal argument');
    const pid = Number(await readFile(join(root, 'api/server.pid'), 'utf8'));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 3000 });
  },
  15000,
);

it('stops an unready dependency without launching its consumer', async () => {
  await commands({ api: { ...serverCommand(), timeoutMs: 600 }, web: appCommand });
  await file(
    'api/server.mjs',
    "import {writeFileSync} from 'node:fs';writeFileSync('server.pid',String(process.pid));setTimeout(()=>process.exit(9),10000);",
  );
  const id = await preview();
  const result = await invoke(...select, '--apply', id);
  expect(result).toMatchObject({
    status: 'failed',
    app: 'api',
    message: 'Loopback readiness timed out.',
  });
  await expect(readFile(join(root, 'web/ran'))).rejects.toMatchObject({ code: 'ENOENT' });
}, 15000);

it('rejects occupied readiness ports and missing executables', async () => {
  const occupied = await listen();
  try {
    await commands({ api: serverCommand(), web: appCommand });
    const id = await preview();
    expect(await invoke(...select, '--apply', id)).toMatchObject({
      status: 'failed',
      message: 'Loopback readiness port is already in use.',
    });
  } finally {
    occupied.close();
  }
  await commands({ api: { argv: ['missing-local-development-command-452'] }, web: appCommand });
  const next = await preview();
  expect(await invoke(...select, '--apply', next)).toMatchObject({
    code: 1,
    status: 'failed',
    app: 'api',
  });
});

it('rejects undeclared, cyclic, malformed or withheld commands', async () => {
  await commands({ missing: appCommand });
  await expect(invoke()).rejects.toThrow(/registered/);
  await commands({ web: appCommand });
  await expect(invoke(...select)).rejects.toThrow(/dependency/);
  await commands({ api: { argv: ['node server.mjs'] } });
  await expect(invoke()).rejects.toThrow(/executable/);
  await commands({ api: { argv: ['node', 'server.mjs', '--token', 'private'] } });
  await expect(invoke()).rejects.toThrow(/withheld/);
  await commands({ web: appCommand, api: serverCommand() });
  await file(
    'api/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludeText: ['server.mjs'] }),
  );
  await expect(invoke(...select)).rejects.toThrow(/withheld/);
  await file(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'api', kind: 'api', root: 'api', dependsOn: ['web'] },
        { id: 'web', kind: 'react', root: 'web', dependsOn: ['api'] },
      ],
    }),
  );
  await expect(invoke()).rejects.toThrow(/cycle/);
});
