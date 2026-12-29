import { integer, relation, text, unique, type ModuleDefinition } from '../definition.js';
import { client } from './files.js';

export const lobby: ModuleDefinition = {
  name: 'lobby',
  version: 1,
  depends: ['auth'],
  resources: {
    lobby_rooms: { code: unique, host: relation('accounts'), capacity: integer },
    lobby_members: {
      seat: unique,
      room: relation('lobby_rooms'),
      account: relation('accounts'),
      expires: text,
    },
  },
  files: {
    'room.ts': String.raw`import type { Context } from '../types.ts';
import { ensure, text, user } from '../input.ts';
import { rows, table } from '../db.ts';
export type Room = { id:string; code:string; host:string; capacity:number };
export type Member = { id:string; account:string; expires:string };
export async function lookup(c:Context, session=false) {
  const account = user(c).id;
  const fields = session ? ['code','session'] : ['code'];
  ensure(Object.keys(c.body).every(key => fields.includes(key)));
  const code = text(c.body,'code',36);
  const locked = c.db.dialect === 'sqlite' ? '' : ' FOR UPDATE';
  const [room] = await rows<Room>(c.db,'lobby_rooms','WHERE code=$1'+locked,[code]);
  ensure(room,404,'Room not found.');
  const now = new Date().toISOString();
  await c.db.query('DELETE FROM '+table(c.db,'lobby_members')+' WHERE room=$1 AND expires<=$2',[room.id,now]);
  const members = await rows<Member>(c.db,'lobby_members','WHERE room=$1',[room.id]);
  const member = members.find(item => item.account === account);
  if (session) ensure(member && member.id === text(c.body,'session',36),409,'Rejoin the room.');
  return {account,room,members,member};
}
`,
    'seats.ts': String.raw`import type { Context } from '../types.ts';
import { ensure } from '../input.ts';
import { put, table } from '../db.ts';
import type { Member, Room } from './room.ts';
export async function seat(c:Context, room:Room, account:string, members:Member[]) {
  const current = members.find(member => member.account === account);
  ensure(current || members.length < room.capacity,409,'Room full.');
  const expires = new Date(Date.now()+60000).toISOString();
  if (current) {
    await c.db.query('UPDATE '+table(c.db,'lobby_members')+' SET expires=$1 WHERE id=$2',[expires,current.id]);
    c.target = current.id;
  } else {
    const seat = room.id+':'+account;
    c.target = await put(c.db,'lobby_members',{seat,room:room.id,account,expires});
  }
  return {code:room.code, session:c.target, expires, host:account === room.host,
    capacity:room.capacity, online:members.length+(current ? 0 : 1)};
}
`,
    'leave.ts': String.raw`import type { Context } from '../types.ts';
import { ensure } from '../input.ts';
import { remove } from '../db.ts';
import { lookup } from './room.ts';
export async function disconnect(c:Context) {
  const { member } = await lookup(c,true);
  c.target = member!.id;
  await remove(c.db,'lobby_members','id',c.target);
  return { disconnected:true };
}
export async function close(c:Context) {
  const { account,room } = await lookup(c,true);
  ensure(account === room.host,403,'Only the host can close the room.');
  c.target = room.id;
  await remove(c.db,'lobby_members','room',room.id);
  await remove(c.db,'lobby_rooms','id',room.id);
  return { closed:true };
}
`,
    'index.ts': String.raw`import { randomUUID } from 'node:crypto';
import type { Routes } from '../types.ts';
import { ensure, number, user } from '../input.ts';
import { put } from '../db.ts';
import { disconnect, close } from './leave.ts';
import { lookup } from './room.ts';
import { seat } from './seats.ts';
export const routes: Routes = {
  'POST create': async c => {
    const host = user(c).id;
    ensure(Object.keys(c.body).every(key => key === 'capacity'));
    const room = { code:randomUUID(), host, capacity:number(c.body,'capacity',2,8) };
    const id = await put(c.db,'lobby_rooms',room);
    return seat(c,{ id,...room },host,[]);
  },
  'POST join': async c => {
    const { account,room,members } = await lookup(c);
    return seat(c,room,account,members);
  },
  'POST heartbeat': async c => {
    const { account,room,members } = await lookup(c,true);
    return seat(c,room,account,members);
  },
  'POST disconnect': disconnect,
  'POST close': close,
};
`,
    'client.ts': client(
      'lobby',
      `export type Session = { code:string; session:string };
export type Seat = Session & { expires:string; host:boolean; capacity:number; online:number };`,
      `    create: (capacity:number) => call<Seat>('create',{capacity}),
    join: (code:string) => call<Seat>('join',{code}),
    heartbeat: ({code,session}:Session) => call<Seat>('heartbeat',{code,session}),
    close: ({code,session}:Session) => call<{closed:true}>('close',{code,session}),
    disconnect: ({code,session}:Session) => call<{disconnected:true}>('disconnect',{code,session}),`,
    ),
  },
};
