import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { arch, cpus, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { createConfiguredWorkspace, createServiceWorkspace } from '../src/backend/workspace.js';
import { workspaceChoice } from '../src/backend/workspace-choice.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { exportBackend } from '../src/backend/export.js';
import { BackendImpactIndex, traceImpact } from '../src/backend/impact.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';

const run = promisify(execFile);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
async function port() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const address = s.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  await new Promise<void>((r) => s.close(() => r()));
  return address.port;
}
async function ready(url: string) {
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {
      /* Startup is asynchronous. */
    }
    await delay(200);
  }
  throw new Error('Server did not start: ' + url);
}
interface RecordData {
  id: string;
  note: string;
  status: string | null;
  tracking_code?: string;
}
type Result = { data: RecordData };
interface Consumer {
  orders: {
    create: (arg: { input: { note: string; tracking_code?: string } }) => Promise<Result>;
    read: (arg: { id: string }) => Promise<Result>;
    cancel: (arg: { id: string; input: { grams: number } }) => Promise<Result>;
  };
}
const active = process.env['SRIJIKA_RUN_BACKEND_REFERENCE'] === '1';
it.skipIf(!active)(
  'verifies the Orders release workflow against an isolated PostgreSQL server',
  async () => {
    const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
    if (!bin)
      throw new Error('Set SRIJIKA_TEST_POSTGRES_BIN to the PostgreSQL binaries directory.');
    const temp = await realpath(await mkdtemp(join(tmpdir(), 'srijika-orders-'))),
      pg = join(temp, 'pg'),
      shop = join(temp, 'shop'),
      api = join(shop, 'apps/api');
    const fixture = join(repo, 'tests/fixtures/backend'),
      files = join(fixture, 'orders');
    const cli = join(repo, 'packages/cli/dist/cli.mjs');
    const times: Record<string, number> = {};
    let started = false;
    const children: ReturnType<typeof spawn>[] = [];
    async function exportClient() {
      const at = performance.now(),
        output = await exportBackend(api);
      times['contractExportMs'] = performance.now() - at;
      for (const file of output.files)
        await copyFile(join(api, output.directory, file), join(shop, 'packages/api-client', file));
      return output;
    }
    try {
      await run(join(bin, 'initdb'), ['-D', pg, '-U', 'postgres', '-A', 'trust', '--no-locale']);
      await run(join(bin, 'pg_ctl'), [
        '-D',
        pg,
        '-l',
        join(temp, 'postgres.log'),
        '-o',
        "-c listen_addresses='' -k " + temp,
        '-w',
        'start',
      ]);
      started = true;
      const url = 'postgresql://postgres@/postgres?host=' + encodeURIComponent(temp);
      vi.stubEnv('DATABASE_URL', url);
      vi.stubEnv('MIGRATION_DATABASE_URL', url);
      vi.stubEnv('SRIJIKA_ADMIN_ENABLED', 'true');
      vi.stubEnv('ORDERS_EDIT_TOKEN', 'reference-editor');
      vi.stubEnv('ORDERS_READ_TOKEN', 'reference-reader');
      const at = performance.now();
      await createServiceWorkspace(shop, 'postgres', ['admin', 'seller'], 'custom');
      times['scaffoldMs'] = performance.now() - at;
      // Check the starter against the local release before the package is published.
      const manifest = join(api, 'package.json');
      const pkg = JSON.parse(await readFile(manifest, 'utf8')) as {
        devDependencies: Record<string, string>;
      };
      pkg.devDependencies['@srijika/cli'] = 'link:' + join(repo, 'packages/cli');
      await writeFile(manifest, JSON.stringify(pkg));
      await run('pnpm', ['install', '--ignore-scripts'], { cwd: shop });
      await run('pnpm', ['--filter', 'api', 'exec', 'tsc', '--noEmit'], { cwd: shop });
      const feature = join(api, 'src/features/orders'),
        action = join(feature, 'operations/cancel'),
        sourceFile = join(feature, 'orders.resource.ts');
      await mkdir(action, { recursive: true });
      await mkdir(join(shop, 'tests'));
      await mkdir(join(api, 'bin'));
      await copyFile(join(api, 'srijika.server.ts'), join(api, 'starter-policies.ts'));
      for (const [src, dest] of [
        ['orders.resource.ts', sourceFile],
        ['cancel.mjs.in', join(action, 'cancel.mjs')],
        ['srijika.server.ts.in', join(api, 'srijika.server.ts')],
        ['srijika.gateways.json', join(api, 'srijika.gateways.json')],
        ['srijika.connections.json', join(shop, 'srijika.connections.json')],
        ['consumer.test.mjs.in', join(shop, 'tests/consumer.test.mjs')],
      ] as const)
        await copyFile(join(files, src), dest);
      await writeFile(join(action, 'cancel.action.ts'), "export {cancel} from './cancel.mjs';\n");
      await run(process.env['SRIJIKA_TEST_CC'] ?? 'cc', [
        join(fixture, 'shipping.c'),
        '-O2',
        '-o',
        join(api, 'bin/shipping'),
      ]);
      await planBackendMigration(api);
      await runBackendMigrations(api, 'apply');
      await exportClient();
      const handwritten = await readFile(join(action, 'cancel.mjs'), 'utf8');
      const cache = new BackendImpactIndex();
      const first = (await loadBackendImpact(shop, cache)).graph;
      const affected = traceImpact(first, 'orders/field/status', 'downstream', { limit: 100 });
      expect(affected.items.map((i) => i.node.id)).toEqual(
        expect.arrayContaining([
          'test/consumer-cancellation',
          'screen/admin/orders',
          'screen/seller/apps/seller/app/page.jsx',
        ]),
      );
      const source = await readFile(sourceFile, 'utf8');
      await writeFile(
        sourceFile,
        source.replace(
          '    shipping_cents:',
          "    tracking_code: { type: 'text', writable: true },\n    shipping_cents:",
        ),
      );
      const planned = await planBackendMigration(api, { dryRun: true });
      expect(planned.sql).toContain('tracking_code');
      await planBackendMigration(api);
      expect((await runBackendMigrations(api, 'apply')).applied).toEqual(['000001', '000002']);
      const exported = await exportClient();
      const again = performance.now(),
        incremental = (await loadBackendImpact(shop, cache)).graph;
      times['incrementalRefreshMs'] = performance.now() - again;
      expect(incremental).toEqual((await loadBackendImpact(shop)).graph);
      expect(incremental.revision).not.toBe(first.revision);
      expect(await readFile(join(action, 'cancel.mjs'), 'utf8')).toBe(handwritten);
      const consumer = join(temp, 'external');
      await mkdir(consumer);
      await copyFile(join(api, exported.directory, 'client.mjs'), join(consumer, 'client.mjs'));
      const make = (await import(pathToFileURL(join(consumer, 'client.mjs')).href)) as {
        createClient: (opts: { baseUrl: string; headers: Record<string, string> }) => Consumer;
      };
      const apiPort = await port(),
        base = 'http://127.0.0.1:' + apiPort;
      children.push(
        spawn(process.execPath, [cli, 'backend', 'serve', api, '--port', String(apiPort)], {
          stdio: 'ignore',
        }),
      );
      await ready(base + '/api/orders');
      expect((await fetch(base + '/admin')).status).toBe(404);
      const client = make.createClient({
        baseUrl: base,
        headers: { authorization: 'Bearer reference-editor' },
      });
      const orders = [];
      for (let i = 0; i < 40; i++)
        orders.push(
          (
            await client.orders.create({
              input: { note: 'Reference ' + i, tracking_code: 'T-' + i },
            })
          ).data,
        );
      const id = orders[0]!.id;
      expect((await client.orders.read({ id })).data.tracking_code).toBe('T-0');
      const verify = (await import(pathToFileURL(join(shop, 'tests/consumer.test.mjs')).href)) as {
        verifyCancellation: (client: Consumer, id: string) => Promise<void>;
      };
      await verify.verifyCancellation(client, id);
      await expect(
        client.orders.cancel({ id: orders[1]!.id, input: { grams: -1 } }),
      ).rejects.toMatchObject({ status: 502 });
      expect((await client.orders.read({ id: orders[1]!.id })).data.status).toBeNull();
      for (let i = 0; i < 5; i++) await client.orders.read({ id });
      const samples = [];
      for (let i = 0; i < 25; i++) {
        const now = performance.now();
        await client.orders.read({ id });
        samples.push(performance.now() - now);
      }
      samples.sort((a, b) => a - b);
      times['readP50Ms'] = samples[12]!;
      times['readP95Ms'] = samples[23]!;
      for (const app of ['admin', 'seller'])
        await run('pnpm', ['--filter', app, 'build'], {
          cwd: shop,
          env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
        });
      const sellerPort = await port(),
        seller = join(shop, 'apps/seller'),
        sellerUrl = 'http://127.0.0.1:' + sellerPort + '/seller';
      children.push(
        spawn(
          process.execPath,
          [
            join(seller, 'node_modules/next/dist/bin/next'),
            'start',
            '--hostname',
            '127.0.0.1',
            '--port',
            String(sellerPort),
          ],
          { cwd: seller, env: { ...process.env, API_ORIGIN: base }, stdio: 'ignore' },
        ),
      );
      await ready(sellerUrl);
      expect(await (await fetch(sellerUrl)).text()).toContain('Reference ');
      await run(process.execPath, [join(repo, 'tests/e2e/generated-admin-smoke.mjs'), shop], {
        cwd: repo,
        timeout: 120000,
      });
      await run(join(bin, 'createdb'), ['-h', temp, '-U', 'postgres', 'managed']);
      const managedUrl = url.replace('/postgres?', '/managed?');
      vi.stubEnv('DATABASE_URL', managedUrl);
      vi.stubEnv('MIGRATION_DATABASE_URL', managedUrl);
      const managed = join(temp, 'managed'),
        managedApi = join(managed, 'apps/api');
      await createConfiguredWorkspace(
        managed,
        workspaceChoice({
          strict: true,
          database: 'postgres',
          apps: ['admin', 'seller'],
        }),
        {},
      );
      // Install the local candidate, then check the original registry dependency declaration.
      const managedManifest = join(managedApi, 'package.json');
      const originalManifest = await readFile(managedManifest);
      await writeFile(managedManifest, JSON.stringify(pkg));
      await run('pnpm', ['install', '--ignore-scripts'], { cwd: managed });
      await writeFile(managedManifest, originalManifest);
      await run('pnpm', ['--filter', 'api', 'exec', 'tsc', '--noEmit'], { cwd: managed });
      await planBackendMigration(managedApi);
      await runBackendMigrations(managedApi, 'apply');
      const verifyStrict = () =>
        run(process.execPath, [cli, 'workspace', 'check', managed, '--strict', '--json']);
      const initial = await verifyStrict().catch((error: unknown) => {
        if (error instanceof Error && 'stdout' in error)
          throw new Error(String(error.stdout), { cause: error });
        throw error;
      });
      const report = JSON.parse(initial.stdout) as {
        passed: boolean;
        layers: { app: string; layer: string; status: string }[];
      };
      expect(report.passed).toBe(true);
      for (const app of ['api', 'admin', 'seller'])
        expect(report.layers).toContainEqual(
          expect.objectContaining({ app, layer: 'typescript', status: 'passed' }),
        );
      for (const app of ['admin', 'seller'])
        await run('pnpm', ['--filter', app, 'build'], { cwd: managed });
      const invalid = join(managed, 'apps/seller/app/invalid.ts');
      await writeFile(
        invalid,
        "import type { Resources } from '@workspace/api-client';\nexport const order: Resources['orders']['row'] = { id: '1', note: true };\n",
      );
      await expect(verifyStrict()).rejects.toMatchObject({
        code: 1,
        stdout: expect.stringContaining('TS2322') as unknown,
      });
      await rm(invalid);
      await run(
        process.execPath,
        [join(repo, 'tests/e2e/generated-admin-smoke.mjs'), managed, '/admin', '--managed'],
        { cwd: repo, timeout: 120000 },
      );
      console.log(
        JSON.stringify({
          node: process.version,
          arch: arch(),
          os: release(),
          cpu: cpus()[0]?.model,
          postgres: (await run(join(bin, 'postgres'), ['--version'])).stdout.trim(),
          rows: 40,
          warmup: 5,
          samples: 25,
          impactBytes: Buffer.byteLength(JSON.stringify(affected)),
          ...times,
        }),
      );
    } finally {
      await Promise.all(
        children.map(async (c) => {
          if (c.exitCode === null && c.signalCode === null) {
            const done = once(c, 'exit');
            c.kill('SIGTERM');
            await done;
          }
        }),
      );
      vi.unstubAllEnvs();
      if (started) await run(join(bin, 'pg_ctl'), ['-D', pg, '-w', 'stop']);
      await rm(temp, { recursive: true, force: true });
    }
  },
  240000,
);
