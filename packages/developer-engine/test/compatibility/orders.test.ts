import { expect, it } from 'vitest';
import { cancelled, checkReply, order } from './orders.js';
import { checkOwnerAccess } from './sessions.js';
import { externalTarget } from './target.js';

const row = order('00000000-0000-4000-8000-000000000001', 'Alpha');
const expected = { data: cancelled(row) };

it('accepts the unmodified cancellation response', async () => {
  await checkReply('cancel', Response.json(expected), 200, expected);
});

it.each([
  ['changed status', 201, expected.data],
  ['leaked private field', 200, { ...expected.data, internal_note: 'hidden' }],
  ['duplicate cancellation', 200, { ...expected.data, cancel_count: 2 }],
] as const)('rejects a %s', async (_reason, status, data) => {
  const changed = Response.json({ data }, { status });
  await expect(checkReply('cancel', changed, 200, expected)).rejects.toThrow(
    status === 200 ? 'cancel response' : 'cancel status',
  );
});

const env = {
  SRIJIKA_ORDERS_BASE_URL: 'http://127.0.0.1:8080/',
  SRIJIKA_ORDERS_DISPOSABLE: '1',
  SRIJIKA_ORDERS_EDITOR_TOKEN: 'editor',
  SRIJIKA_ORDERS_READER_TOKEN: 'reader',
  SRIJIKA_ORDERS_USERNAME: 'owner',
  SRIJIKA_ORDERS_PASSWORD: 'synthetic',
};

it('requires explicit disposable service settings before sending any request', () => {
  expect(externalTarget({})).toBeUndefined();
  expect(externalTarget(env)?.baseUrl).toBe('http://127.0.0.1:8080');
  expect(() => externalTarget({ ...env, SRIJIKA_ORDERS_DISPOSABLE: '0' })).toThrow(/disposable/);
  expect(() => externalTarget({ ...env, SRIJIKA_ORDERS_PASSWORD: '' })).toThrow(/PASSWORD/);
  expect(() => externalTarget({ ...env, SRIJIKA_ORDERS_EDITOR_TOKEN: 'reader' })).toThrow(
    /distinct/,
  );
  for (const url of [
    '',
    'https://user@example.org',
    'https://example.org/api',
    'http://example.org',
  ]) {
    expect(() => externalTarget({ ...env, SRIJIKA_ORDERS_BASE_URL: url })).toThrow();
  }
});

it('keeps unexpected service data out of diagnostics', async () => {
  const invalid = new Response('sensitive content', {
    headers: { 'content-type': 'application/json' },
  });
  await expect(checkReply('read', invalid, 200, {})).rejects.toThrow(
    /^read returned invalid JSON\.$/,
  );
  const nonempty = Response.json({ data: [{ note: 'sensitive content' }] });
  await expect(checkReply('list', nonempty, 200, { data: [] })).rejects.toThrow(/^list response:/);
  expect(() => externalTarget({ ...env, SRIJIKA_ORDERS_READER_TOKEN: 'sensitive\ndata' })).toThrow(
    /^Invalid token format for READER_TOKEN$/,
  );
});

it('rejects missing Orders permissions even when the management flags pass', () => {
  expect(() => checkOwnerAccess({ canManage: true, canExplore: true, resources: {} })).toThrow(
    /Orders permissions/,
  );
});
