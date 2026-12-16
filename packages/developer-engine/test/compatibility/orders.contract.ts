import { it } from 'vitest';
import { checkOrders } from './orders.js';
import { checkSessions } from './sessions.js';
import { externalTarget, type OrdersTarget } from './target.js';

async function verify(target: OrdersTarget) {
  await checkOrders(target);
  await checkSessions(target.baseUrl, target.username, target.password);
}

it('preserves the Orders HTTP and session contracts', async () => {
  const target = externalTarget(process.env);
  if (target) return verify(target);
  const { withOrdersFixture } = await import('./fixture.js');
  await withOrdersFixture(verify);
}, 120000);
