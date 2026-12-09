import starter from './starter-policies.mjs';
import { cancel } from './src/features/orders/operations/cancel/cancel.mjs';
export default {
  ...starter,
  actions: { 'orders.cancel': cancel },
  gateways: {
    shipping: { executables: { [process.platform + '-' + process.arch]: 'bin/shipping' } },
  },
};
