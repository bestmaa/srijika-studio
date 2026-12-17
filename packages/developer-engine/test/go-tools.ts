import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect } from 'vitest';

export function tools(work: string) {
  const keep = [
    'HOME',
    'USERPROFILE',
    'PATH',
    'SYSTEMROOT',
    'TMP',
    'TEMP',
    'GOROOT',
    'GOCACHE',
    'GOMODCACHE',
    'LOCALAPPDATA',
  ];
  const env = {
    ...Object.fromEntries(keep.map((key) => [key, process.env[key]])),
    GOENV: 'off',
    GOTOOLCHAIN: 'local',
    CGO_ENABLED: '0',
    GOWORK: join(work, 'go.work'),
    GOPROXY: 'off',
    GOSUMDB: 'sum.golang.org',
  };
  const go = (args: string[], cwd = work, overrides: Record<string, string> = {}) =>
    promisify(execFile)('go', args, { cwd, env: { ...env, ...overrides }, timeout: 180_000 });
  const format = async (name: string) => {
    const { stdout } = await promisify(execFile)('gofmt', ['-l', name], {
      cwd: work,
      env,
      timeout: 15_000,
    });
    expect(stdout).toBe('');
  };
  return { go, format, env };
}
