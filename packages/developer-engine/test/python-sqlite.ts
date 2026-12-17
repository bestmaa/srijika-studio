import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { initializeBackend } from '../src/backend/database.js';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { pythonGenerator } from '../src/backend/python-generator.js';
import { pythonOrdersSource } from './python-orders.js';

export const python = process.env['SRIJIKA_TEST_PYTHON'] ?? '';
const execute = promisify(execFile);
const request = fileURLToPath(
  new URL('../../../tests/fixtures/backend/python-sqlite/request.py', import.meta.url),
);
const boot =
  'import runpy,sys;sys.path[:0]=sys.argv[2:];runpy.run_path(sys.argv[1],run_name="__main__")';

interface Order {
  id: string;
  note: string;
  amount: number | null;
  paid: boolean | null;
  placed: string | null;
}
interface Answer {
  data: Order;
}
interface SDK {
  createClient(options: { baseUrl: string; headers: HeadersInit; fetch: typeof fetch }): {
    orders: {
      create(args: { input: Partial<Order> }): Promise<Answer>;
      read(args: { id: string }): Promise<Answer>;
      update(args: { id: string; input: Partial<Order> }): Promise<Answer>;
      cancel(args: { id: string; input: { reason: string } }): Promise<Answer>;
      list(): Promise<{ data: Order[] }>;
      delete(args: { id: string }): Promise<unknown>;
    };
  };
}

async function related(root: string) {
  const fields = {
    accounts: {
      owner: { type: 'boolean', required: true },
      active: { type: 'boolean', required: true },
      username: { type: 'text', required: true, unique: true },
      password_hash: { type: 'text', required: true, private: true },
    },
    entries: {
      account_id: { type: 'uuid', required: true, references: 'accounts.id' },
      order_id: { type: 'uuid', required: true, references: 'orders.id' },
      cents: { type: 'integer', required: true },
    },
  };
  await Promise.all(
    Object.entries(fields).map(async ([id, columns]) => {
      const folder = join(root, 'src/features', id);
      await mkdir(folder, { recursive: true });
      const declaration = {
        id,
        fields: { id: { type: 'uuid', primary: true }, ...columns },
        operations: {},
      };
      await writeFile(
        join(folder, id + '.resource.py'),
        "RESOURCE = r'''" + JSON.stringify(declaration) + "'''\n",
      );
    }),
  );
}

export async function localProject(runtime?: string) {
  const root = await pythonOrdersSource();
  if (runtime) await related(root);
  await initializeBackend(root, 'sqlite');
  const generation = await planBackendGeneration(root, pythonGenerator);
  await applyBackendGeneration(root, generation.planId, pythonGenerator);
  const output = join(root, generation.directory);
  const target = 'python';
  const artifacts = await exportBackend(root, undefined, { target });
  const sdk = (await import(
    pathToFileURL(join(root, artifacts.directory, 'client.mjs')).href
  )) as SDK;
  await planBackendMigration(root, { target });
  await runBackendMigrations(root, 'apply');

  async function invoke(task: unknown): Promise<unknown> {
    const proc = execute(
      python,
      ['-I', '-B', ...(runtime ? [] : ['-S']), '-c', boot, request, output, join(root, 'src')],
      {
        cwd: root,
        env: {
          PATH: process.env['PATH'],
          SystemRoot: process.env['SystemRoot'],
          DATABASE_URL: runtime ?? 'invalid',
        },
        timeout: 15000,
      },
    );
    proc.child.stdin?.end(JSON.stringify(task));
    return JSON.parse((await proc).stdout) as unknown;
  }
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const body: unknown = request.body ? await request.json() : undefined;
    const { status, body: result } = (await invoke({
      method: request.method,
      path: url.pathname + url.search,
      headers: Object.fromEntries(request.headers),
      body,
    })) as { status: number; body: unknown };
    return status === 204 ? new Response(null, { status }) : Response.json(result, { status });
  };
  const { orders } = sdk.createClient({
    baseUrl: 'http://orders.test',
    headers: { authorization: 'Bearer demo' },
    fetch: send,
  });
  return { root, orders, invoke, revision: artifacts.revision };
}
