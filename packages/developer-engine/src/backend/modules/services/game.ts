import { integer, relation, text, unique, type ModuleDefinition } from '../definition.js';
import { accounts, client, events, receipt } from './files.js';

const event = { ticket: unique, account: relation('accounts'), created: text };
const award = { ...event, reward: text, amount: integer };

export const leaderboard: ModuleDefinition = {
  name: 'leaderboard',
  version: 1,
  depends: ['auth'],
  resources: { game_scores: { ...event, actor: relation('accounts'), points: integer } },
  files: {
    'events.ts': events,
    'accounts.ts': accounts,
    'index.ts': String.raw`import type { Routes } from '../types.ts';
import { number, owner, user } from '../input.ts';
import { table } from '../db.ts';
import { recipient } from './accounts.ts';
import { record, ticket } from './events.ts';
export const routes: Routes = {
  'POST record': async c => {
    const actor = owner(c).id;
    const key = ticket(c,['username','points']);
    const points = number(c.body,'points',0,1000000);
    const account = await recipient(c);
    return record(c,'game_scores',{ ticket:key, account, actor, points });
  },
  'GET top': async c => {
    user(c);
    const sql = 'SELECT a.username, MAX(s.points) AS points FROM '+table(c.db,'game_scores')+' s '
      +'JOIN '+table(c.db,'accounts')+' a ON s.account=a.id WHERE a.active=1 '
      +'GROUP BY a.username ORDER BY MAX(s.points) DESC,a.username LIMIT 50';
    return (await c.db.query(sql)).rows;
  },
};
`,
    'client.ts': client(
      'leaderboard',
      `${receipt}
export type Standing = { username:string; points:number };`,
      `    record: (input:Standing & { ticket:string }) => call<Receipt>('record',input),
    top: () => call<Standing[]>('top'),`,
    ),
  },
};

export const rewards: ModuleDefinition = {
  name: 'rewards',
  version: 1,
  depends: ['auth'],
  resources: { reward_grants: { ...award, actor: relation('accounts') }, reward_claims: award },
  files: {
    'events.ts': events,
    'accounts.ts': accounts,
    'list.ts': String.raw`import type { Context } from '../types.ts';
import { user } from '../input.ts';
import { table } from '../db.ts';
export async function mine(c:Context) {
  const sql = 'SELECT g.ticket,g.reward,g.amount,CASE WHEN r.id IS NULL THEN 0 ELSE 1 END AS claimed FROM '
    +table(c.db,'reward_grants')+' g LEFT JOIN '+table(c.db,'reward_claims')
    +' r ON g.ticket=r.ticket WHERE g.account=$1 ORDER BY g.created DESC,g.id LIMIT 100';
  return (await c.db.query(sql,[user(c).id])).rows;
}
`,
    'index.ts': String.raw`import type { Routes } from '../types.ts';
import { ensure, owner, text, user } from '../input.ts';
import { first } from '../db.ts';
import { recipient } from './accounts.ts';
import { record, ticket } from './events.ts';
import { mine } from './list.ts';
export const routes: Routes = {
  'POST grant': async c => {
    const actor = owner(c).id;
    const key = ticket(c,['username','reward']);
    const reward = text(c.body,'reward');
    ensure(reward === 'flare' || reward === 'prism');
    const amount = reward === 'flare' ? 1 : 5;
    const account = await recipient(c);
    return record(c,'reward_grants',{ ticket:key, account, actor, reward, amount });
  },
  'POST claim': async c => {
    const account = user(c).id;
    const key = ticket(c,[]);
    const grant = await first(c.db,'reward_grants','ticket',key);
    ensure(grant && grant.account === account,404,'No award for this player.');
    return record(c,'reward_claims',{ ticket:key, account, reward:grant.reward, amount:grant.amount });
  },
  'GET mine': mine,
};
`,
    'client.ts': client(
      'rewards',
      `${receipt}
export type Award = { ticket:string; reward:'flare'|'prism' };`,
      `    grant: (input:Award & { username:string }) => call<Receipt>('grant',input),
    claim: (ticket:string) => call<Receipt>('claim',{ticket}),
    mine: () => call<(Award & { amount:number; claimed:0|1 })[]>('mine'),`,
    ),
  },
};
