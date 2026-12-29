import { expect, it, vi } from 'vitest';
import { business, signedIn } from './service-fixture.js';

it('simulates owner payments and transitions without exposing customer history', async () => {
  const { call, owner, player, guest, client } = await signedIn([
    ...business,
    'roles',
    'audit',
    'billing',
    'notifications',
  ]);
  const input = { username: 'player', ticket: 'test-sale', currency: 'INR', amount_minor: 750 };
  const simulate = 'payments/simulate';
  await call(simulate, 401, '', input);
  await call(simulate, 403, player, input);
  for (const change of [
    { amount_minor: 0 },
    { amount_minor: 0.1 },
    { currency: 'XX' },
    { mode: 'live' },
    { account: 'guest' },
  ])
    await call(simulate, 400, owner, { ...input, ...change });
  vi.stubEnv('SRIJIKA_PAYMENTS', 'live');
  await call(simulate, 503, owner, input);
  expect(await call('payments/mine', 200, player)).toEqual([]);
  vi.stubEnv('SRIJIKA_PAYMENTS', 'local');
  const receipt = await call<{ id: string }>(simulate, 200, owner, input);
  expect(receipt).toMatchObject({ repeated: false, status: 'simulated' });
  expect(await call(simulate, 200, owner, input)).toEqual({ ...receipt, repeated: true });
  await call(simulate, 409, owner, { ...input, username: 'guest' });
  await call(simulate, 409, owner, { ...input, amount_minor: 1000 });
  expect(await call('payments/mine', 200, guest)).toEqual([]);
  expect(await call('payments/mine', 200, player)).toEqual([
    {
      id: receipt.id,
      ticket: 'test-sale',
      currency: 'INR',
      amount_minor: 750,
      status: 'simulated',
    },
  ]);
  expect(await call('billing/list', 200, owner)).toEqual([]);
  expect(await call('roles/matrix', 200, player)).toEqual([]);

  const start = { username: 'player', ticket: 'enroll', plan: 'basic', action: 'start' };
  const cancel = { ...start, ticket: 'cancel', action: 'cancel' };
  const change = 'subscriptions/change';
  await call(change, 403, player, start);
  await call(change, 400, owner, { ...start, plan: 'unlimited' });
  await call(change, 409, owner, cancel);
  vi.stubEnv('SRIJIKA_SUBSCRIPTIONS', 'off');
  await call(change, 503, owner, start);
  vi.stubEnv('SRIJIKA_SUBSCRIPTIONS', 'local');
  const original = await call<{ id: string }>(change, 200, owner, start);
  await call(change, 409, owner, { ...start, ticket: 'duplicate' });
  await call(change, 409, owner, { ...cancel, plan: 'plus' });
  await call(change, 200, owner, cancel);
  expect(await call(change, 200, owner, start)).toEqual({ ...original, repeated: true });
  await call(change, 409, owner, { ...start, plan: 'plus' });
  const subscriber = await client<{ mine: () => Promise<unknown> }>('subscriptions', player);
  expect(await subscriber.mine()).toEqual({ plan: 'basic', action: 'cancel', revision: 2 });
  expect(await call('subscriptions/mine', 200, guest)).toBeNull();
}, 30000);

it('delivers a local message once per sender and keeps other inboxes private', async () => {
  const { call, player, guest, owner, client } = await signedIn(['messaging', 'notifications']);
  const input = { username: 'guest', message: 'Meet at the harbor', ticket: 'meetup' };
  const send = 'messaging/send';
  await call(send, 401, '', input);
  await call(send, 400, player, { ...input, sender: 'manager' });
  await call(send, 400, player, { ...input, message: ' ' });
  await call(send, 404, player, { ...input, username: 'missing' });
  vi.stubEnv('SRIJIKA_MESSAGING', 'off');
  await call(send, 503, player, input);
  vi.stubEnv('SRIJIKA_MESSAGING', 'local');
  const sender = await client<{ send: (input: object) => Promise<{ id: string }> }>(
    'messaging',
    player,
  );
  const receipt = await sender.send(input);
  expect(await sender.send(input)).toEqual({ ...receipt, repeated: true });
  await call(send, 409, player, { ...input, message: 'Changed' });
  await call(send, 200, owner, { ...input, username: 'player' });
  vi.stubEnv('SRIJIKA_MESSAGING', 'off');
  expect(await call('messaging/inbox', 200, guest)).toEqual([
    {
      id: receipt.id,
      message: input.message,
      sender: 'player',
      created: expect.any(String) as unknown,
    },
  ]);
  expect(await call('messaging/inbox?username=guest', 200, owner)).toEqual([]);
  expect(await call('notifications/inbox', 200, guest)).toEqual([]);
}, 30000);
