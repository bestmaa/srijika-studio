import { createGateways } from '../../packages/developer-engine/src/backend/gateways.js';
import type { BackendModel } from '../../packages/developer-engine/src/backend/model.js';

const model: BackendModel = {
  version: 1,
  locations: {},
  dependencies: [],
  resources: [
    {
      id: 'orders',
      file: 'quote.ts',
      fields: {},
      operations: { quote: { method: 'POST', path: '/api/orders/:id/quote', policy: 'benchmark' } },
    },
  ],
};

export async function openQuote() {
  const port = Number(process.env['SRIJIKA_QUOTE_PORT']);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid quote port.');
  const shipping = { url: 'http://127.0.0.1:' + port + '/quote' };
  const api = await createGateways(process.cwd(), model, { shipping });
  return {
    close: () => api.close(),
    async call(i: number) {
      const output = await api.call('orders.quote', 'shipping', { grams: 100 + (i % 250) });
      return typeof output['cents'] === 'number' ? output['cents'] : -1;
    },
  };
}
