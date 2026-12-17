import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { quote } from '../../../examples/native-gateways/src/features/orders/operations/quote/quote.js';
import { local, operator } from '../../../examples/native-gateways/src/shared/access/index.js';
import { queryBackend } from '../src/backend/authoring.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import {
  buildHosts,
  generate,
  generators,
  markWorker,
  nativeCall,
  prerequisites,
  project,
} from './native-gateway-hosts.js';
import { withPostgres } from './rust-postgres.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const enabled =
  bin && process.env['SRIJIKA_TEST_RUST'] === '1' && process.env['SRIJIKA_TEST_GO'] === '1';
afterEach(() => vi.unstubAllEnvs());

it('tracks gateway dependencies across targets without starting the declared executable', async () => {
  const { root } = await project();
  await markWorker(root);
  for (const target of ['typescript', 'rust', 'go'] as const) {
    const upstream = await queryBackend(root, 'gateway/shipping', {
      target,
      direction: 'upstream',
    });
    expect(JSON.stringify(upstream)).toContain('external/shipping/carrier-rates');
    const downstream = await queryBackend(root, 'gateway/shipping', { target });
    expect(JSON.stringify(downstream)).toContain('orders/operation/quote');
  }
  await generate(root);
  const files = await Promise.all(
    generators.map((g) =>
      readFile(join(root, '.srijika/generated/backend', g.id, 'gateways.json'), 'utf8'),
    ),
  );
  expect(files[0]).toBe(files[1]);
  expect(files[0]).not.toMatch(/manifest|bin\/|SHIPPING|carrier-rates/);
  expect(JSON.parse(files[0]!)).toMatchObject({
    version: 1,
    gateways: {
      shipping: { mode: 'native', operations: ['orders.quote'], timeoutMs: 1000, concurrency: 2 },
    },
  });
  const file = join(root, 'srijika.gateways.json');
  const original = await readFile(file, 'utf8');
  for (const g of generators) {
    const before = await planBackendGeneration(root, g);
    expect(before.manifest.locations['gateway/shipping']?.file).toBe('srijika.gateways.json');
    await writeFile(file, original.replace('"native"', '"http"'));
    await expect(applyBackendGeneration(root, before.planId, g)).rejects.toThrow(/stale/i);
    await writeFile(file, original.replace('orders.quote', 'orders.read'));
    await expect(planBackendGeneration(root, g)).rejects.toThrow(/custom operation/i);
    await writeFile(file, original);
  }
  expect(await readdir(root)).not.toContain('launched');
}, 30000);

async function hono(root: string, id: string, url?: string) {
  const { model } = await inspectBackend(root);
  if (!model) throw new Error('Missing quote model.');
  const token = randomUUID();
  vi.stubEnv('QUOTE_TOKEN', token);
  const shipping = url
    ? { url }
    : { executables: { [process.platform + '-' + process.arch]: 'bin/shipping' } };
  const runtime = await createBackendHttpApp(root, model, {
    authenticate: local,
    providers: { local },
    policies: { operator },
    actions: { quote },
    gateways: { shipping },
  });
  const call = async (grams: number) => {
    const response = await runtime.app.request('/api/orders/' + id + '/quote', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ grams }),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  };
  return { call, close: runtime.close };
}

async function carrier() {
  const seen: number[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      raw += chunk;
    });
    req.on('end', () => {
      const {
        id,
        input: { grams },
      } = JSON.parse(raw) as { id: string; input: { grams: number } };
      seen.push(grams);
      res.writeHead(grams === 3 ? 503 : 200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          version: 1,
          id: grams === 1 ? 'other' : id,
          output: {
            cents: grams === 2 ? 'bad' : grams === 4 ? -1 : grams === 5 ? 2147483648 : 110,
            sequence: 1,
          },
        }),
      );
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a local port.');
  return {
    seen,
    url: 'http://127.0.0.1:' + address.port,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
it.skipIf(!enabled)(
  'commits pure quotes and rolls back failures on Hono, Go and Rust without retrying the gateway',
  async () => {
    const { root, work } = await project();
    await generate(root);
    await prerequisites(root, work);
    const id = randomUUID();
    await planBackendMigration(root);
    await withPostgres(work, bin!, async ({ admin, url, runtime }) => {
      vi.stubEnv('DATABASE_URL', runtime);
      await runBackendMigrations(root, 'apply', url);
      await admin.query(
        'GRANT USAGE ON SCHEMA srijika_data,srijika_meta TO orders_runtime; GRANT SELECT ON srijika_meta.migrations TO orders_runtime; GRANT SELECT,UPDATE ON srijika_data.orders TO orders_runtime;',
      );
      await admin.query('INSERT INTO srijika_data.orders(id) VALUES($1)', [id]);
      const saved = async () =>
        (
          await admin.query<{ shipping_cents: number }>(
            'SELECT shipping_cents FROM srijika_data.orders WHERE id=$1',
            [id],
          )
        ).rows[0]!.shipping_cents;
      const http = await carrier();
      try {
        for (const transport of ['native', 'http']) {
          const endpoint = transport === 'http' ? http.url : undefined;
          if (endpoint) {
            const path = join(root, 'srijika.gateways.json');
            await writeFile(path, (await readFile(path, 'utf8')).replace('"native"', '"http"'));
            await generate(root);
          }
          const binaries = await buildHosts(root, work);
          const ts = await hono(root, id, endpoint);
          try {
            for (const call of [
              ts.call,
              ...binaries.map((file) => nativeCall(root, file, runtime, id, endpoint)),
            ]) {
              await admin.query('UPDATE srijika_data.orders SET shipping_cents=55 WHERE id=$1', [
                id,
              ]);
              expect(await call(100)).toEqual({
                status: 200,
                body: { data: { id, shipping_cents: 110 } },
              });
              expect(await saved()).toBe(110);
              const errors = endpoint
                ? ([
                    [1, 502],
                    [2, 502],
                    [3, 502],
                    [4, 502],
                    [5, 502],
                  ] as const)
                : ([
                    [-1, 502],
                    [99999, 504],
                  ] as const);
              for (const [grams, status] of errors) {
                expect(await call(grams)).toMatchObject({ status });
                expect(await saved()).toBe(110);
              }
            }
          } finally {
            await ts.close();
          }
        }
        expect(http.seen).toEqual(Array(3).fill([100, 1, 2, 3, 4, 5]).flat());
      } finally {
        await http.close();
      }
    });
  },
  600000,
);
