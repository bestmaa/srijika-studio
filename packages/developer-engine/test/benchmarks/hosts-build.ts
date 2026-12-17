import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { inspectBackendIR, serializeBackendIR } from '../../src/backend/ir.js';
import { planBackendMigration, readMigrations } from '../../src/backend/migrations.js';
import * as go from '../go-operations.js';
import * as rust from '../rust-operations.js';

export const poolLimit = 8;
const engine = fileURLToPath(new URL('../../', import.meta.url));
const esbuild = createRequire(join(engine, '../cli/package.json')).resolve('esbuild/bin/esbuild');

async function compileHono(work: string) {
  const build = join(work, 'hono-build');
  const folder = 'test/benchmarks/hosts';
  await mkdir(build);
  await Promise.all([
    cp(join(engine, 'src'), join(build, 'src'), { recursive: true }),
    cp(join(engine, folder), join(build, folder), { recursive: true }),
    symlink(join(engine, 'node_modules'), join(build, 'node_modules'), 'junction'),
  ]);
  // pg defaults to ten connections. Only configure the isolated benchmark build.
  const service = join(build, 'src/backend/service.ts');
  const source = await readFile(service, 'utf8');
  const constructor = 'new Pool({ connectionString: url, connectionTimeoutMillis: 10000 })';
  const pieces = source.split(constructor);
  if (pieces.length !== 2) throw new Error('Check the Hono PostgreSQL pool settings.');
  await writeFile(
    service,
    pieces.join(
      'new Pool({ connectionString: url, connectionTimeoutMillis: 10000, max: ' + poolLimit + ' })',
    ),
  );
  await promisify(execFile)(
    esbuild,
    [
      folder + '/hono.ts',
      '--bundle',
      '--platform=node',
      '--target=node22',
      '--format=esm',
      '--outfile=hono.mjs',
      '--external:pg',
      '--external:typescript',
      '--external:hono',
      '--external:@hono/node-server',
      '--external:@electric-sql/*',
    ],
    { cwd: build, timeout: 60000 },
  );
  return join(build, 'hono.mjs');
}

async function copyApi(work: string, source: string) {
  const api = join(work, 'hono-api');
  const file = 'src/features/orders/operations/cancel/cancel.action.ts';
  await mkdir(join(api, 'src/features/orders/operations/cancel'), { recursive: true });
  await mkdir(join(api, 'src/features/items'));
  const { routes } = JSON.parse(await readFile(join(source, 'srijika.bindings.json'), 'utf8')) as {
    routes: unknown;
  };
  await Promise.all([
    ...['orders', 'items'].map((name) => {
      const path = 'src/features/' + name + '/' + name + '.resource.ts';
      return cp(join(source, path), join(api, path));
    }),
    cp(join(engine, 'test/benchmarks/hosts/cancel.ts'), join(api, file)),
    writeFile(join(api, 'srijika.bindings.json'), JSON.stringify({ version: 1, routes })),
  ]);
  return api;
}

async function compare(api: string, target: 'typescript' | 'go' | 'rust') {
  const { ir } = await inspectBackendIR(api, target);
  if (!ir) throw new Error('Invalid ' + target + ' benchmark contract.');
  return serializeBackendIR(ir);
}

export async function build(work: string) {
  const [rustRoot, goRoot, entry] = await Promise.all([
    rust.prepare(work),
    go.prepare(work),
    compileHono(work),
  ]);
  const api = await copyApi(work, rustRoot);
  const contracts = await Promise.all([
    compare(rustRoot, 'rust'),
    compare(goRoot, 'go'),
    compare(api, 'typescript'),
  ]);
  if (new Set(contracts).size !== 1) throw new Error('The benchmark resource contracts differ.');
  await planBackendMigration(api);
  const migrations = await readMigrations(api);
  if (migrations.length !== 1) throw new Error('Expected a clean Orders and Items migration.');
  const history = join(work, 'history.json');
  await writeFile(history, JSON.stringify(migrations.map(({ id, checksum }) => [id, checksum])), {
    flag: 'wx',
  });
  const [rustBinary, goBinary] = await Promise.all([
    rust.release(rustRoot, work),
    go.release(goRoot, work),
  ]);
  const standalone = join(work, 'rust-orders');
  await copyFile(rustBinary, standalone);
  return { api, entry, history, rustBinary: standalone, goBinary };
}
