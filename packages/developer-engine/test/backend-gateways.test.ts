import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, realpath, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';
import { createGateways } from '../src/backend/gateways.js';
import { initializeBackend } from '../src/backend/database.js';

const roots: string[] = [];
const cc = process.env['SRIJIKA_TEST_CC'] ?? 'cc';
async function project(mode: 'http' | 'native', timeoutMs = 1500) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-gateway-')));
  roots.push(root);
  await initializeBackend(root, 'pglite');
  const owner = join(root, 'src/features/orders');
  await mkdir(join(owner, 'operations/quote'), { recursive: true });
  await writeFile(join(owner, 'operations/quote/quote.action.ts'), "export const name='quote';");
  await writeFile(
    join(owner, 'orders.resource.ts'),
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{quote:{policy:'staff'}}};",
  );
  await writeFile(
    join(root, 'srijika.gateways.json'),
    JSON.stringify({
      version: 1,
      gateways: {
        shipping: {
          mode,
          input: { grams: 'integer' },
          output: { cents: 'integer', sequence: 'integer' },
          operations: ['orders.quote'],
          concurrency: 1,
          timeoutMs,
        },
      },
    }),
  );
  const compiled = await inspectBackend(root);
  if (!compiled.model) throw new Error('Unexpected compiler error');
  return { root, model: compiled.model };
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
it('rejects gateway modes and scalar types that are not JSON strings', async () => {
  const { root } = await project('http');
  const path = join(root, 'srijika.gateways.json');
  const source = await readFile(path, 'utf8');
  for (const type of ['"http"', '"integer"']) {
    await writeFile(path, source.replace(type, '[' + type + ']'));
    const result = await inspectBackend(root);
    expect(result.model).toBeNull();
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'backend/gateway' }));
  }
});
it('validates HTTP frames, cancellation, admission limits and closed runtimes', async () => {
  const { root, model } = await project('http', 250);
  let started!: () => void;
  const gate = new Promise<void>((r) => {
    started = r;
  });
  async function respond(req: IncomingMessage, res: ServerResponse) {
    let raw = '';
    for await (const chunk of req) raw += String(chunk);
    const frame = JSON.parse(raw) as { id: string; input: { grams: number } };
    if (frame.input.grams === 0) {
      started();
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        version: frame.input.grams === 4 ? 2 : 1,
        id: frame.id,
        output: { cents: 110, sequence: 1 },
      }),
    );
  }
  const server = createServer((req, res) => {
    void respond(req, res).catch(() => res.destroy());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP port.');
  const runtime = await createGateways(root, model, {
    shipping: { url: 'http://127.0.0.1:' + address.port },
  });
  const call = (grams: number, signal?: AbortSignal) =>
    runtime.call('orders.quote', 'shipping', { grams }, signal);
  try {
    expect(await call(100)).toEqual({ cents: 110, sequence: 1 });
    await expect(runtime.call('orders.read', 'shipping', { grams: 100 })).rejects.toMatchObject({
      status: 403,
    });
    await expect(runtime.call('orders.quote', 'shipping', { grams: 'bad' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(call(4)).rejects.toMatchObject({ status: 502 });
    const controller = new AbortController(),
      blocked = call(0, controller.signal);
    await gate;
    await expect(call(1)).rejects.toMatchObject({ status: 503 });
    controller.abort();
    await expect(blocked).rejects.toMatchObject({ status: 504 });
    await expect(call(0)).rejects.toMatchObject({ status: 504 });
  } finally {
    await runtime.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
  await expect(call(1)).rejects.toMatchObject({ status: 503 });
});
it.skipIf(spawnSync(cc, ['--version']).status !== 0)(
  'reuses a compiled native worker and traces a service-supplied manifest',
  async () => {
    const { root, model } = await project('native', 500);
    const executable = process.platform === 'win32' ? 'shipping.exe' : 'shipping';
    const fixture = fileURLToPath(
      new URL('../../../tests/fixtures/backend/shipping.c', import.meta.url),
    );
    await promisify(execFile)(cc, [fixture, '-O2', '-o', join(root, executable)]);
    const binding = {
      shipping: { executables: { [process.platform + '-' + process.arch]: executable } },
    };
    await expect(createGateways(root, model, { shipping: { executables: {} } })).rejects.toThrow(
      'Unsupported platform',
    );
    const runtime = await createGateways(root, model, binding);
    try {
      expect(await runtime.call('orders.quote', 'shipping', { grams: 100 })).toEqual({
        cents: 110,
        sequence: 1,
      });
      expect(await runtime.call('orders.quote', 'shipping', { grams: 50 })).toEqual({
        cents: 105,
        sequence: 2,
      });
      await expect(runtime.call('orders.quote', 'shipping', { grams: -1 })).rejects.toMatchObject({
        status: 502,
      });
      expect(await runtime.call('orders.quote', 'shipping', { grams: 10 })).toEqual({
        cents: 101,
        sequence: 1,
      });
      await expect(
        runtime.call('orders.quote', 'shipping', { grams: 99999 }),
      ).rejects.toMatchObject({ status: 504 });
      expect(await runtime.call('orders.quote', 'shipping', { grams: 10 })).toEqual({
        cents: 101,
        sequence: 1,
      });
    } finally {
      await runtime.close();
    }
    expect(
      (await loadBackendImpact(root)).graph.nodes.some((n) => n.id === 'external/shipping/opaque'),
    ).toBe(true);
    await mkdir(join(root, 'gateways'));
    await writeFile(
      join(root, 'gateways/shipping.manifest.json'),
      JSON.stringify({ version: 1, dependencies: ['carrier-rates'] }),
    );
    const conf = join(root, 'srijika.gateways.json'),
      source = await readFile(conf, 'utf8');
    await writeFile(
      conf,
      source.replace('"native"', '"native","manifest":"gateways/shipping.manifest.json"'),
    );
    expect(
      (await loadBackendImpact(root)).graph.edges.some(
        (e) => e.from === 'gateway/shipping' && e.to === 'external/shipping/carrier-rates',
      ),
    ).toBe(true);
  },
  30000,
);
