import { createServer, type Server } from 'node:http';
import type { BackendAdapter } from '@srijika/cli/adapter';
import { exchange } from './exchange.ts';
import { listen, shutdown } from './listener.ts';

export function createNodeHost(port = 0, hostname = '127.0.0.1') {
  let server: Server | undefined;
  let address: string | undefined;
  function origin() {
    if (!address) throw new Error('Start the HTTP host first.');
    return address;
  }
  const adapter: BackendAdapter = {
    version: 1,
    capabilities: ['sessions', 'gateways'],
    async start(context) {
      if (server) throw new Error('The HTTP host already started.');
      server = createServer({ requestTimeout: 30000 }, (request, response) => {
        void exchange(request, response, origin(), (message) => context.dispatch(message));
      });
      address = await listen(server, hostname, port, context.signal);
    },
    async close() {
      if (server) await shutdown(server);
      server = undefined;
    },
  };
  return { adapter, origin };
}
