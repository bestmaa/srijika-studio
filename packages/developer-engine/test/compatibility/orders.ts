import { isDeepStrictEqual } from 'node:util';
import { expect } from 'vitest';
import type { OrdersTarget } from './target.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;

export function order(id: string, note: string) {
  return { id, note, status: null, shipping_cents: null, cancel_count: null };
}

export function cancelled(row: ReturnType<typeof order>) {
  return { ...row, status: 'cancelled', shipping_cents: 110, cancel_count: 1 };
}

async function readReply(label: string, response: Response, status: number): Promise<unknown> {
  expect(response.status, label + ' status').toBe(status);
  expect(response.headers.get('content-type'), label).toMatch(/^application\/json(?:;|$)/iu);
  try {
    return await response.json();
  } catch {
    throw new Error(label + ' returned invalid JSON.');
  }
}

function compare(label: string, received: unknown, expected: unknown) {
  // A misconfigured external target could contain real rows. Never print them on failure.
  expect(isDeepStrictEqual(received, expected), label + ' response').toBe(true);
}

export async function checkReply(
  label: string,
  response: Response,
  status: number,
  expected: unknown,
) {
  compare(label, await readReply(label, response, status), expected);
}

export async function checkOrders({ baseUrl, readerToken, editorToken }: OrdersTarget) {
  const call = (token: string, method: string, suffix: string, data?: object) =>
    fetch(baseUrl + '/api/orders' + suffix, {
      method,
      headers: {
        ...(token && { authorization: 'Bearer ' + token }),
        'content-type': 'application/json',
      },
      ...(data && { body: JSON.stringify(data) }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  const get = async (suffix: string, status: number, expected: unknown) =>
    checkReply(
      'GET /api/orders' + suffix,
      await call(readerToken, 'GET', suffix),
      status,
      expected,
    );
  const create = async (note: string) => {
    const res = await call(editorToken, 'POST', '', { note });
    const body = await readReply('POST /api/orders', res, 201);
    const id = (body as { data?: { id?: unknown } } | null)?.data?.id;
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Expected an order UUID.');
    const row = order(id, note);
    compare('POST /api/orders', body, { data: row });
    return row;
  };

  await get('', 200, { data: [], page: { limit: 25, offset: 0, hasMore: false } });
  const denied = { error: 'Operation forbidden.' };
  await checkReply('anonymous list', await call('', 'GET', ''), 403, denied);
  await checkReply(
    'reader create',
    await call(readerToken, 'POST', '', { note: 'denied' }),
    403,
    denied,
  );
  await checkReply('wrong type', await call(editorToken, 'POST', '', { note: 42 }), 400, {
    error: 'Invalid value for note.',
  });
  await checkReply(
    'private input',
    await call(editorToken, 'POST', '', { internal_note: 'hidden' }),
    400,
    {
      error: 'Field cannot be written: internal_note',
    },
  );
  await get('?limit=101', 400, { error: 'Invalid pagination.' });
  await get('?filter.internal_note=test', 400, { error: 'Unknown query field.' });
  await get('/invalid', 400, { error: 'Invalid value for id.' });
  await get('/00000000-0000-0000-0000-000000000000', 404, { error: 'Record not found.' });

  const beta = await create('Beta');
  const alpha = await create('Alpha');
  expect(alpha.id).not.toBe(beta.id);
  await get('?sort=note&limit=1', 200, {
    data: [alpha],
    page: { limit: 1, offset: 0, hasMore: true },
  });
  await get('?sort=note&limit=1&offset=1', 200, {
    data: [beta],
    page: { limit: 1, offset: 1, hasMore: false },
  });
  await get('?filter.note=Beta', 200, {
    data: [beta],
    page: { limit: 25, offset: 0, hasMore: false },
  });
  const path = '/' + beta.id;
  await checkReply(
    'reader update',
    await call(readerToken, 'PATCH', path, { note: 'denied' }),
    403,
    denied,
  );
  await get(path, 200, { data: beta });
  const updated = { ...beta, note: 'Beta updated' };
  await checkReply(
    'editor update',
    await call(editorToken, 'PATCH', path, { note: updated.note }),
    200,
    {
      data: updated,
    },
  );

  const cancel = (id: string, grams: number) =>
    call(editorToken, 'POST', '/' + id + '/cancel', { grams });
  await checkReply('failed cancellation', await cancel(beta.id, -1), 502, {
    error: 'Gateway worker stopped.',
  });
  await get(path, 200, { data: updated });

  const expected = { data: cancelled(alpha) };
  await checkReply(
    'reader cancel',
    await call(readerToken, 'POST', '/' + alpha.id + '/cancel', { grams: 100 }),
    403,
    denied,
  );
  await get('/' + alpha.id, 200, { data: alpha });
  const replies = await Promise.all([cancel(alpha.id, 100), cancel(alpha.id, 100)]);
  for (const reply of replies) await checkReply('concurrent cancellation', reply, 200, expected);
  await get('/' + alpha.id, 200, expected);
}
