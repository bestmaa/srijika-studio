import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'vitest';

const example = fileURLToPath(new URL('../../../examples/go-prototype/', import.meta.url));

function buildEnvironment() {
  const names = [
    'HOME',
    'USERPROFILE',
    'PATH',
    'SYSTEMROOT',
    'TMP',
    'TEMP',
    'GOROOT',
    'GOCACHE',
    'LOCALAPPDATA',
  ];
  return {
    ...Object.fromEntries(names.map((name) => [name, process.env[name]])),
    CGO_ENABLED: '0',
    GOWORK: 'off',
    GOENV: 'off',
    GOTOOLCHAIN: 'local',
    GOPROXY: 'off',
  };
}

export async function withGoPrototype(
  work: string,
  ir: string,
  run: (origin: string) => Promise<void>,
) {
  const file = process.platform === 'win32' ? 'go-orders.exe' : 'go-orders';
  const binary = join(work, file);
  await promisify(execFile)('go', ['build', '-o', binary, '.'], {
    cwd: example,
    env: buildEnvironment(),
    timeout: 180_000,
  });

  const cwd = join(work, 'go-host');
  await mkdir(cwd);
  const original = await readFile(ir, 'utf8');
  const invalid = join(work, 'unsupported.ir.json');
  for (const changed of [
    original.replace('"version":1', '"version":2'),
    original.replaceAll('"policy":"staff"', '"policy":"other"'),
    original.replace('"integer":"int32"', '"integer":"int64"'),
  ]) {
    expect(changed).not.toBe(original);
    await writeFile(invalid, changed, { mode: 0o600 });
    const result: unknown = await promisify(execFile)(binary, [invalid], {
      cwd,
      env: { PATH: '' },
      timeout: 5000,
    }).catch((error: unknown) => error);
    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(result).toHaveProperty('stderr', expect.stringContaining('Orders model'));
  }
  const child = spawn(binary, [ir], {
    cwd,
    env: { PATH: '' },
    timeout: 30_000,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve));
  const lines = createInterface({ input: child.stdout });
  try {
    const address = await new Promise<string>((resolve, reject) => {
      lines.once('line', resolve);
      child.once('error', reject);
      child.once('close', () => reject(new Error('Go stopped before reporting its address.')));
    });
    if (!/^http:\/\/127\.0\.0\.1:\d+$/u.test(address))
      throw new Error('Expected a loopback address from the Go prototype.');
    await run(address);
  } finally {
    lines.close();
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 6000);
    await closed;
    clearTimeout(timer);
  }
  if (process.platform !== 'win32' && (await closed) !== 0)
    throw new Error('Go did not shut down cleanly.');
}
