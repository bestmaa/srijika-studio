import { expect, it, vi } from 'vitest';
import { games, signedIn } from './service-fixture.js';

it('only ranks verified scores and records one server-priced claim per grant', async () => {
  const { call, player, guest, owner, client } = await signedIn([...games, 'audit']);
  const score = { username: 'player', points: 75, ticket: 'run-one' };
  const record = 'leaderboard/record';
  await call('leaderboard/top', 401);
  await call(record, 403, player, score);
  for (const points of [-1, 1.5, 1000001, '50', null])
    await call(record, 400, owner, { ...score, points });
  await call(record, 400, owner, { ...score, rank: 1 });
  await call(record, 404, owner, { ...score, username: 'missing' });
  const receipt = await call<{ id: string }>(record, 200, owner, score);
  expect(await call(record, 200, owner, score)).toEqual({ ...receipt, repeated: true });
  await call(record, 409, owner, { ...score, points: 76 });
  await call(record, 200, owner, { ...score, ticket: 'run-two', points: 70 });
  await call(record, 200, owner, { ...score, ticket: 'run-three', username: 'guest', points: 99 });
  const board = await client<{ top: () => Promise<unknown> }>('leaderboard', player);
  expect(await board.top()).toEqual([
    { username: 'guest', points: 99 },
    { username: 'player', points: 75 },
  ]);

  const award = { username: 'player', ticket: 'level-one', reward: 'prism' };
  const grant = 'rewards/grant';
  await call(grant, 403, player, award);
  await call(grant, 400, owner, { ...award, reward: 'unlimited' });
  await call(grant, 400, owner, { ...award, amount: 100 });
  const issued = await call<{ id: string }>(grant, 200, owner, award);
  expect(await call(grant, 200, owner, award)).toEqual({ ...issued, repeated: true });
  await call(grant, 409, owner, { ...award, username: 'guest' });
  await call(grant, 409, owner, { ...award, reward: 'flare' });
  const claim = { ticket: award.ticket };
  const route = 'rewards/claim';
  await call(route, 404, guest, claim);
  await call(route, 400, player, { ...claim, amount: 10 });
  expect(await call('rewards/mine', 200, guest)).toEqual([]);
  expect(await call('rewards/mine', 200, player)).toEqual([
    { ...claim, reward: 'prism', amount: 5, claimed: 0 },
  ]);
  const [first, second] = await Promise.all(
    [0, 1].map(() => call<{ id: string; repeated: boolean }>(route, 200, player, claim)),
  );
  expect(first!.id).toBe(second!.id);
  expect([first!.repeated, second!.repeated].sort()).toEqual([false, true]);
  expect(await call('rewards/mine', 200, player)).toEqual([
    { ...claim, reward: 'prism', amount: 5, claimed: 1 },
  ]);
}, 30000);

type Seat = {
  code: string;
  session: string;
  capacity: number;
  host: boolean;
  online: number;
  expires: string;
};
it('enforces lobby capacity, authenticated leases and disconnect ownership', async () => {
  const { call, player, guest, owner, client } = await signedIn(['lobby']);
  const create = 'lobby/create',
    join = 'lobby/join',
    heartbeat = 'lobby/heartbeat',
    disconnect = 'lobby/disconnect';
  await call(create, 401, '', { capacity: 2 });
  for (const capacity of [1, 2.5, 9]) await call(create, 400, owner, { capacity });
  const host = await call<Seat>(create, 200, owner, { capacity: 2 });
  expect(host).toMatchObject({ online: 1, host: true, capacity: 2 });
  const code = host.code;
  await call(join, 404, player, { code: 'missing' });
  await call(join, 400, player, { code, capacity: 4 });
  const member = await client<{
    join: (code: string) => Promise<Seat>;
    heartbeat: (seat: Seat) => Promise<Seat>;
    disconnect: (seat: Seat) => Promise<{ disconnected: true }>;
  }>('lobby', player);
  const seat = await member.join(code);
  expect(seat).toMatchObject({ code, online: 2, host: false, capacity: 2 });
  expect((await member.join(code)).session).toBe(seat.session);
  expect((await member.heartbeat(seat)).session).toBe(seat.session);
  await call(join, 409, guest, { code });
  await call(disconnect, 409, owner, { code, session: seat.session });
  await call(heartbeat, 409, guest, { code, session: seat.session });
  await call('lobby/close', 403, player, { code, session: seat.session });
  expect(await member.disconnect(seat)).toEqual({ disconnected: true });
  const replacement = await member.join(code);
  expect(replacement.session).not.toBe(seat.session);
  await call(disconnect, 409, player, { code, session: seat.session });
  await call(join, 409, guest, { code });
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 125000);
  await member.heartbeat(replacement);
  vi.restoreAllMocks();
  await call(heartbeat, 409, player, { code, session: replacement.session });
  expect(await call(join, 200, guest, { code })).toMatchObject({ online: 2 });
  expect(await call('lobby/close', 200, owner, { code, session: host.session })).toEqual({
    closed: true,
  });
  await call(join, 404, player, { code });
}, 30000);
