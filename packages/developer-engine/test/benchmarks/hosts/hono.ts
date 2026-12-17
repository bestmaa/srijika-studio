import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { inspectBackend } from '../../../src/backend/compiler.js';
import { createBackendHttpApp } from '../../../src/backend/http.js';
import { OperationError, type RuntimeBindings } from '../../../src/backend/operation-types.js';
import { cancel } from './cancel.js';

function quote(grams: number) {
  if (grams < 0 || grams > 100_000) throw new OperationError(502, 'Gateway worker stopped.');
  return 100 + Math.floor(grams / 10);
}

const access: RuntimeBindings = {
  authenticate(request) {
    const header = request.headers.get('authorization');
    if (!header?.startsWith('Bearer ')) return null;
    const token = header.slice(7);
    const roles = ['reader', 'editor', 'scoped'].filter(
      (role) => token && process.env['SRIJIKA_' + role.toUpperCase() + '_TOKEN'] === token,
    );
    return roles.length === 1 ? roles[0] : null;
  },
  policies: {
    reader({ actor, resource }) {
      if (actor === 'reader' || actor === 'editor') return {};
      if (actor === 'scoped' && resource === 'orders')
        return { where: { note: 'Beta updated' }, readable: ['id', 'note'], writable: [] };
      return false;
    },
    editor: ({ actor }) => (actor === 'editor' ? {} : false),
  },
  actions: { 'orders.cancel': (context) => cancel(context, quote) },
};

// Use the same admission limit and redacted request accounting as the release examples.
function measured(handle: (request: Request) => Response | Promise<Response>) {
  let active = 0;
  return async (request: Request) => {
    const start = performance.now();
    const id = randomUUID();
    active++;
    try {
      const response =
        active > 32
          ? Response.json({ error: 'Service busy.' }, { status: 503 })
          : await handle(request);
      response.headers.set('x-request-id', id);
      process.stderr.write(
        JSON.stringify({
          request_id: id,
          status: response.status,
          duration_ms: Math.floor(performance.now() - start),
        }) + '\n',
      );
      return response;
    } finally {
      active--;
    }
  };
}

async function run() {
  const root = process.cwd();
  const { model } = await inspectBackend(root);
  if (!model) throw new Error('Invalid API.');
  const service = await createBackendHttpApp(root, model, access);
  try {
    const server = serve({
      fetch: measured(service.app.fetch),
      hostname: '127.0.0.1',
      port: 0,
      overrideGlobalObjects: false,
    });
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing loopback port.');
    process.once('SIGTERM', () => server.close());
    process.stdout.write('http://127.0.0.1:' + address.port + '\n');
    await once(server, 'close');
  } finally {
    await service.close();
  }
}

void run().catch(() => {
  process.stderr.write('Hono benchmark server failed.\n');
  process.exitCode = 1;
});
