import { integer, relation, text, unique, type ModuleDefinition } from '../definition.js';
import { accounts, client, events, localAdapter, receipt } from './files.js';

const event = {
  ticket: unique,
  account: relation('accounts'),
  actor: relation('accounts'),
  created: text,
};

export const payments: ModuleDefinition = {
  name: 'payments',
  version: 1,
  depends: ['auth'],
  resources: { payment_events: { ...event, amount_minor: integer, currency: text, status: text } },
  files: {
    'accounts.ts': accounts,
    'events.ts': events,
    'adapter.ts': localAdapter('payments'),
    'index.ts': String.raw`import type { Routes } from '../types.ts';
import { ensure, number, owner, text, user } from '../input.ts';
import { rows } from '../db.ts';
import { record, ticket } from './events.ts';
import { recipient } from './accounts.ts';
import { local } from './adapter.ts';
export const routes: Routes = {
  'POST simulate': async c => {
    const actor = owner(c).id;
    local();
    const key = ticket(c,['username','amount_minor','currency']);
    const currency = text(c.body,'currency',3);
    ensure(/^[A-Z]{3}$/.test(currency));
    const amount_minor = number(c.body,'amount_minor',1,100000000);
    const account = await recipient(c);
    const event = { ticket:key, actor, account, amount_minor, currency, status:'simulated' };
    return { ...await record(c,'payment_events',event), status:event.status };
  },
  'GET mine': async c => {
    const list = await rows(c.db,'payment_events','WHERE account=$1 ORDER BY created DESC,id LIMIT 100',[user(c).id]);
    return list.map(({id,ticket,amount_minor,currency,status}) => ({id,ticket,amount_minor,currency,status}));
  },
};
`,
    'client.ts': client(
      'payments',
      `${receipt}
export type Payment = { ticket:string; amount_minor:number; currency:string };
export type Simulation = { status:'simulated' };`,
      `    simulate: (input:Payment & { username:string }) => call<Receipt & Simulation>('simulate',input),
    mine: () => call<(Payment & Simulation & { id:string })[]>('mine'),`,
    ),
  },
};

export const messaging: ModuleDefinition = {
  name: 'messaging',
  version: 1,
  depends: ['auth'],
  resources: { local_messages: { ...event, message: text } },
  files: {
    'accounts.ts': accounts,
    'events.ts': events,
    'adapter.ts': localAdapter('messaging'),
    'index.ts': String.raw`import type { Routes } from '../types.ts';
import { text, user } from '../input.ts';
import { table } from '../db.ts';
import { record, ticket } from './events.ts';
import { recipient } from './accounts.ts';
import { local } from './adapter.ts';
export const routes: Routes = {
  'POST send': async c => {
    const actor = user(c).id;
    local();
    const key = actor + ':' + ticket(c,['username','message']);
    const message = text(c.body,'message',1000);
    const account = await recipient(c);
    return record(c,'local_messages',{ticket:key, actor, account, message});
  },
  'GET inbox': async c => {
    const sql = 'SELECT m.id,m.message,m.created,a.username AS sender FROM '+table(c.db,'local_messages')
      +' m JOIN '+table(c.db,'accounts')+' a ON m.actor=a.id WHERE m.account=$1 ORDER BY m.created DESC,m.id LIMIT 100';
    return (await c.db.query(sql,[user(c).id])).rows;
  },
};
`,
    'client.ts': client(
      'messaging',
      `${receipt}
export type Message = { id:string; message:string; created:string; sender:string };`,
      `    send: (input:{ ticket:string; username:string; message:string }) => call<Receipt>('send',input),
    inbox: () => call<Message[]>('inbox'),`,
    ),
  },
};

export const subscriptions: ModuleDefinition = {
  name: 'subscriptions',
  version: 1,
  depends: ['auth'],
  resources: { subscription_events: { ...event, plan: text, action: text, revision: integer } },
  files: {
    'accounts.ts': accounts,
    'events.ts': events,
    'adapter.ts': localAdapter('subscriptions'),
    'state.ts': String.raw`import type { DB } from '../types.ts';
import { rows } from '../db.ts';
export async function current(db:DB, account:string) {
  const list = await rows<{plan:string;action:string;revision:number}>(db,'subscription_events',
    'WHERE account=$1 ORDER BY revision DESC LIMIT 1',[account]);
  const item = list[0];
  return item ? { plan:item.plan, action:item.action, revision:item.revision } : null;
}
`,
    'index.ts': String.raw`import type { Routes } from '../types.ts';
import { ensure, owner, text, user } from '../input.ts';
import { first } from '../db.ts';
import { recipient } from './accounts.ts';
import { record, ticket } from './events.ts';
import { current } from './state.ts';
import { local } from './adapter.ts';
export const routes: Routes = {
  'POST change': async c => {
    const actor = owner(c).id;
    local();
    const key = ticket(c,['username','plan','action']);
    const plan = text(c.body,'plan'), action = text(c.body,'action');
    ensure(['basic','plus'].includes(plan) && ['start','cancel'].includes(action));
    const account = await recipient(c);
    const prior = await first(c.db,'subscription_events','ticket',key);
    const previous = await current(c.db,account);
    if (!prior) {
      const active = previous?.action === 'start';
      ensure(action === 'start' ? !active : active && previous.plan === plan,409,'Invalid transition.');
    }
    const revision = prior?.revision ?? (previous?.revision ?? 0)+1;
    return record(c,'subscription_events',{ ticket:key, actor, account, plan, action, revision });
  },
  'GET mine': async c => current(c.db,user(c).id),
};
`,
    'client.ts': client(
      'subscriptions',
      `${receipt}
export type Change = { plan:'basic'|'plus'; action:'start'|'cancel' };`,
      `    change: (input:Change & { ticket:string; username:string }) => call<Receipt>('change',input),
    mine: () => call<(Change & { revision:number }) | null>('mine'),`,
    ),
  },
};
