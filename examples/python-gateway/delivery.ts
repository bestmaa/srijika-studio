import type { AdapterContext } from '@srijika/cli/adapter';
import type { Lease } from '@srijika/cli/queue';
import type { Report } from './publish.ts';

export function deliver(context: AdapterContext, authorization: string) {
  return async ({ payload }: Lease<Report>, signal: AbortSignal) => {
    const url = 'http://localhost/api/orders/' + encodeURIComponent(payload.order) + '/summary';
    const response = await context.dispatch(
      new Request(url, {
        method: 'POST',
        signal,
        body: JSON.stringify({ confirmed: true }),
        headers: { authorization, 'content-type': 'application/json' },
      }),
    );
    if (response.status !== 200) throw new Error('Summary rejected.');
  };
}
