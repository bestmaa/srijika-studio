import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Client } from 'pg';
import { expect, it } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { verifyStorage } from './storage-postgres.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const source = fileURLToPath(new URL('../../go-storage/', import.meta.url));

async function build(work: string) {
  const output = join(work, process.platform === 'win32' ? 'verify.exe' : 'verify');
  const keys = [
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
    ...Object.fromEntries(keys.map((key) => [key, process.env[key]])),
    GOENV: 'off',
    GOTOOLCHAIN: 'local',
    CGO_ENABLED: '0',
    GOWORK: 'off',
    GOPROXY: process.env['GOPROXY'] ?? 'https://proxy.golang.org',
    GOSUMDB: 'sum.golang.org',
  };
  await promisify(execFile)('go', ['build', '-mod=readonly', '-o', output, './cmd/verify'], {
    cwd: source,
    env,
    timeout: 180_000,
  });
  return output;
}

async function extraChecks(admin: Client, binary: string, runtime: string) {
  for (const schema of ['srijika_data', 'srijika_meta']) {
    await admin.query('GRANT CREATE ON SCHEMA ' + schema + ' TO orders_runtime');
    try {
      await promisify(execFile)(binary, ['--expect-denied'], {
        env: { PATH: '', DATABASE_URL: runtime },
        timeout: 10_000,
      });
    } finally {
      await admin.query('REVOKE CREATE ON SCHEMA ' + schema + ' FROM orders_runtime');
    }
  }
  await admin.query(`
    CREATE TABLE public.positive(value integer CHECK (value > 0));
    GRANT INSERT ON public.positive TO orders_runtime;
    CREATE TABLE public.legacy_lines (
      tenant text, seq bigint, tags text[], PRIMARY KEY (tenant, seq)
    );
    INSERT INTO public.legacy_lines VALUES
      ('other', 9223372036854775807, ARRAY['hidden']),
      ('chosen', 9223372036854775807, ARRAY['a,b',NULL,'NULL']);
    GRANT SELECT ON public.legacy_lines TO orders_runtime;
  `);
  return ['check', 'ddl', 'history', 'multiple', 'stale'];
}

it('checks the Go PostgreSQL driver and verifier against the 28-line ownership rules', async () => {
  const report = await inspectBackendArchitecture(source, 'go');
  expect(report.diagnostics).toEqual([]);
  const files = report.files.map((file) => file.path);
  expect(files).toContain('cmd/verify/main.go');
  expect(files.some((name) => name.startsWith('postgres/'))).toBe(true);
  expect(report.files.every((file) => file.meaningfulLines <= 28)).toBe(true);
});

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1' && !!bin)(
  'checks pooled Go writes, locks and cancelled transactions against a TypeScript reader',
  () => verifyStorage('Go', bin!, build, extraChecks),
  240000,
);
