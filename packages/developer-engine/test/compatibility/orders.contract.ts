import { it } from 'vitest';
import { checkOrders } from './orders.js';
import { checkSessions } from './sessions.js';
import { externalTarget, type OrdersTarget } from './target.js';

async function verify(target: OrdersTarget) {
  await checkOrders(target);
  await checkSessions(target.baseUrl, target.username, target.password);
}

const target = externalTarget(process.env);
if (target) {
  it('preserves the external Orders HTTP and session contracts', () => verify(target), 120000);
} else {
  it.each(['Hono', 'Node HTTP'] as const)(
    '%s preserves the Orders HTTP and session contracts',
    async (host) => {
      const { withOrdersFixture } = await import('./fixture.js');
      await withOrdersFixture(host, verify);
    },
    120000,
  );
}
