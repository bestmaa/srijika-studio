import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { inspectBackend } from '../../src/backend/compiler.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../../src/backend/http.js';

const api = process.cwd();
const { model } = await inspectBackend(api);
if (!model) throw new Error('Invalid pilot API.');
const service = await createBackendHttpApp(api, model, {
  ...(await loadRuntimeBindings(api)),
  ...(existsSync('srijika.gateways.json') && {
    gateways: {
      shipping: { executables: { [process.platform + '-' + process.arch]: 'bin/shipping' } },
    },
  }),
});
try {
  const server = serve({
    fetch: service.app.fetch,
    hostname: '127.0.0.1',
    port: 0,
    overrideGlobalObjects: false,
  });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing pilot address.');
  process.once('SIGTERM', () => server.close());
  process.stdout.write('http://127.0.0.1:' + address.port + '\n');
  await once(server, 'close');
} finally {
  await service.close();
}
