import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { identityTables } from '../src/backend/workspace-starter.js';
import { planBackendGeneration, applyBackendGeneration } from '../src/backend/generation.js';
import { pythonGenerator } from '../src/backend/python-generator.js';
import { pythonOrdersSource } from './python-orders.js';
import type { Call } from './rust-operations.js';

const python = process.env['SRIJIKA_TEST_PYTHON'];
const script = fileURLToPath(
  new URL('../../../tests/fixtures/backend/python-identity/serve.py', import.meta.url),
);
const boot =
  'import runpy,sys;sys.path[:0]=sys.argv[3:];runpy.run_path(sys.argv[1],run_name="__main__")';

interface Listener {
  origin: string;
  off: string;
  custom: string;
  direct: Call;
}
export async function localIdentity() {
  const root = await pythonOrdersSource();
  await Promise.all(
    Object.entries(identityTables()).map(async ([name, source]) => {
      const file = join(root, name);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, source);
    }),
  );
  await initializeBackend(root, 'sqlite');
  await planBackendMigration(root, { target: 'python' });
  const plan = await planBackendGeneration(root, pythonGenerator);
  await runBackendMigrations(root, 'apply');
  await applyBackendGeneration(root, plan.planId, pythonGenerator);
  return { root, output: join(root, plan.directory) };
}

// Give the TypeScript owner workspace the same columns as the Python example.
export async function alignOrders(project: string, api: string) {
  const path = 'src/features/orders/orders.resource.';
  const resource = await readFile(join(project, path + 'py'), 'utf8');
  const { fields } = JSON.parse(resource.split("'''")[1]!) as { fields: object };
  const source = await readFile(join(api, path + 'ts'), 'utf8');
  await writeFile(
    join(api, path + 'ts'),
    source.replace(/fields:.*,/u, 'fields: ' + JSON.stringify(fields) + ','),
  );
}

export async function withPythonIdentity(
  project: { root: string; output: string },
  api: string,
  url: string | undefined,
  run: (listener: Listener) => Promise<void>,
  roles = false,
) {
  if (!python) throw new Error('Set SRIJIKA_TEST_PYTHON.');
  const driver = url ? 'postgres' : 'sqlite';
  const child = spawn(
    python,
    [
      '-I',
      '-B',
      ...(!url ? ['-S'] : []),
      '-c',
      boot,
      script,
      driver,
      project.output,
      join(project.root, 'src'),
    ],
    {
      cwd: api,
      env: { ...(url && { DATABASE_URL: url }), ...(roles && { SRIJIKA_TEST_ROLES: '1' }) },
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 60000,
    },
  );
  const ended = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  child.stderr.resume();
  child.stdin.on('error', () => child.kill());
  const stream = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function next() {
    const entry = await stream.next();
    if (entry.done)
      throw new Error('The Python identity fixture closed before sending a response.');
    return JSON.parse(entry.value) as unknown;
  }
  try {
    const origins = await next();
    expect(
      Array.isArray(origins) &&
        origins.length === 3 &&
        origins.every(
          (value: unknown) =>
            typeof value === 'string' && /^http:\/\/127\.0\.0\.1:[0-9]+$/u.test(value),
        ),
    ).toBe(true);
    const [origin, off, custom] = origins as [string, string, string];
    const direct: Call = async (token, method, path, body, cookie, sourceOrigin) => {
      const headers = {
        'content-type': 'application/json',
        ...(token && { authorization: 'Bearer ' + token }),
        ...(cookie && { cookie }),
        ...(sourceOrigin && { origin: sourceOrigin }),
      };
      child.stdin.write(JSON.stringify({ method, path, body, headers }) + '\n');
      return (await next()) as Awaited<ReturnType<Call>>;
    };
    await run({ origin, off, custom, direct });
  } finally {
    child.stdin.end();
    expect(await ended).toBe(0);
  }
}
