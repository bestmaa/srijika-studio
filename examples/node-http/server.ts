import { loadRuntimeBindings, startBackendAdapter } from '@srijika/cli/adapter';
import { createNodeHost } from './host.ts';

const [root, port = '3000', ...extra] = process.argv.slice(2);
if (!root || extra.length || !/^\d{1,5}$/u.test(port) || Number(port) > 65535) {
  throw new Error('Run node server.ts <api-directory> [port].');
}

const host = createNodeHost(Number(port));
const bindings = await loadRuntimeBindings(root);
const handle = await startBackendAdapter(root, bindings, host.adapter);
function close() {
  void handle.close().catch(() => {
    console.error('Could not shut down the HTTP host cleanly.');
    process.exitCode = 1;
  });
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
console.log('Serving the API at ' + host.origin());
