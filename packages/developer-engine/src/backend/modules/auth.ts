import { type ModuleDefinition, text, unique, integer, relation } from './definition.js';
export const definition: ModuleDefinition = {
  name: 'auth',
  version: 1,
  depends: [],
  resources: {
    accounts: { username: unique, verifier: text, active: integer, owner: integer },
    sessions: { account: relation('accounts'), digest: unique, expires: text },
  },
  files: {
    'password.ts': String.raw`import { promisify } from 'node:util';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { ensure } from '../input.ts';

const derive = promisify(scrypt);
export async function passwordHash(value:string) {
  ensure(value.length >= 12 && value.length <= 256,400,'Use 12 to 256 characters.');
  const salt = randomBytes(24).toString('hex');
  const key = await derive(value, salt, 64) as Buffer;
  return salt + ':' + key.toString('hex');
}
export async function matches(value:string, stored:string) {
  const [salt, expected] = stored.split(':');
  const actual = await derive(value, salt!, 64) as Buffer;
  return timingSafeEqual(actual,Buffer.from(expected!,'hex'));
}
export function bootstrap(value:string) {
  const expected=process.env.SRIJIKA_INITIAL_OWNER;
  ensure(expected && expected.length>=32,403,'Owner setup unavailable.');
  const a=Buffer.from(expected), b=Buffer.from(value);
  ensure(a.length===b.length&&timingSafeEqual(a,b),403);
}
`,
    'accounts.ts': String.raw`import { first, put, rows } from '../db.ts';
import { ensure, text } from '../input.ts';
import type { Context, Row, Identity } from '../types.ts';
import { passwordHash, bootstrap } from './password.ts';

export type Account = {id:string;username:string; verifier:string; active:number; owner:number};
export function publicUser(a: Account): Identity {
  return {id:a.id,username:a.username,owner:a.owner===1};
}
export function username(body:Row) {
  const value=text(body,'username',64).toLowerCase();
  ensure(/^[a-z][a-z0-9._-]*$/.test(value));
  return value;
}
export async function create(c: Context, initial=false) {
  if(initial) {
    bootstrap(text(c.body,'setup',512));
    ensure(!(await rows(c.db,'accounts','LIMIT 1')).length,409,'Owner already configured.');
  } else ensure(c.user?.owner,403);
  const name=username(c.body);
  ensure(!await first(c.db,'accounts','username',name),409,'Name already taken.');
  const verifier=await passwordHash(text(c.body,'password',256));
  c.target=await put(c.db,'accounts',{username:name,verifier,active:1,owner:Number(initial)});
  return {id:c.target,username:name,owner:initial};
}
`,
    'session.ts': String.raw`import { createHash, randomBytes } from 'node:crypto';
import { first, put, remove } from '../db.ts';
import type { Context, DB } from '../types.ts';
import { publicUser, type Account } from './accounts.ts';

const digest=(v:string)=>createHash('sha256').update(v).digest('hex');
const token=(r:Request)=>r.headers.get('cookie')?.match(/(?:^|; *)sj_session=([a-f0-9]{64})(?:;|$)/)?.[1];
export async function identity(request: Request, db: DB) {
  const value=token(request);
  if(!value) return null;
  const session=await first<{account:string;expires:string}>(db,'sessions','digest',digest(value));
  if(!session || Number(session.expires)<=Date.now()) return null;
  const account=await first<Account>(db,'accounts','id',session.account);
  return account?.active ? publicUser(account) : null;
}
export async function session(c: Context, account?: Account) {
  const old=token(c.request);
  if(old) await remove(c.db,'sessions','digest',digest(old));
  const value=account ? randomBytes(32).toString('hex') : '';
  const age=account ? 8*3600 : 0;
  if(account)await put(c.db,'sessions',{account:account.id,digest:digest(value),expires:String(Date.now()+age*1000)});
  const secure=process.env.SRIJIKA_LOCAL_HTTP==='1'?'':'; Secure';
  const cookie='sj_session='+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+age+secure;
  return Response.json({data:account?publicUser(account):null},{headers:{'set-cookie':cookie}});
}
`,
    'change.ts': String.raw`import { first, put, remove, rows } from '../db.ts';
import { ensure, owner, text } from '../input.ts';
import type { Context } from '../types.ts';
import { type Account, publicUser } from './accounts.ts';
import { passwordHash } from './password.ts';

export async function change(c:Context, key:'password'|'owner'|'active') {
  owner(c);
  const account=await first<Account>(c.db,'accounts','username',text(c.body,'username'));
  ensure(account,404,'Unknown account.');
  if(key==='password') account.verifier=await passwordHash(text(c.body,'password',256));
  else {
    const flag=c.body[key];
    ensure(typeof flag==='boolean');
    if(account.owner && account.active && !flag) {
      const others=await rows(c.db,'accounts','WHERE active=1 AND owner=1 AND id<>$1 LIMIT 1',[account.id]);
      ensure(others.length,409,'Keep an active owner.');
    }
    account[key]=Number(flag);
  }
  await put(c.db,'accounts',account,'id');
  await remove(c.db,'sessions','account',account.id);
  c.target=account.id;
  return {...publicUser(account),active:!!account.active};
}
`,
    'index.ts': String.raw`import { first, rows } from '../db.ts';
import { ensure, owner, text, user } from '../input.ts';
import type { Routes } from '../types.ts';
import { create, username, publicUser, type Account } from './accounts.ts';
import { matches } from './password.ts';
import { session } from './session.ts';
import { change } from './change.ts';

export const routes: Routes = {
  'POST bootstrap': c=>create(c,true),
  'POST create': c=>create(c),
  'POST sign-in': async c=>{
    const account=await first<Account>(c.db,'accounts','username',username(c.body));
    const valid=await matches(text(c.body,'password',256),account?.verifier??('0'.repeat(48)+':'+'0'.repeat(128)));
    ensure(account?.active && valid,401,'Invalid login.');
    c.target=account.id;
    return session(c,account);
  },
  'POST sign-out': async c=>{c.target=user(c).id;return session(c);},
  'GET me': async c=>user(c),
  'GET list': async c=>{
    owner(c);
    return (await rows<Account>(c.db,'accounts','ORDER BY username')).map(a=>({...publicUser(a),active:!!a.active}));
  },
  'POST reset': c=>change(c,'password'),
  'POST active': c=>change(c,'active'),
  'POST owner': c=>change(c,'owner'),
};
`,
  },
  page: String.raw`'use client';
import { useState, type FormEvent } from 'react';
export default function SignIn() {
  const [status,setStatus]=useState('');
  async function send(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    const data=new FormData(form);
    const logout=(event.nativeEvent as SubmitEvent).submitter?.id==='logout';
    try{
      const r=await fetch('/api/_modules/auth/'+(logout?'sign-out':'sign-in'),{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(logout?{}:Object.fromEntries(data))
      });
      setStatus(!r.ok?'Request denied':logout?'Signed out':'Signed in');
    } catch {setStatus('Check your connection');}
    form.reset();
  }
  return <main><h1>Account</h1><form onSubmit={send}>
    <label>Username <input name="username" autoComplete="username" required /></label>
    <label>Password <input name="password" type="password" autoComplete="current-password" required /></label>
    <button>Sign in</button><button id="logout" formNoValidate>Sign out</button>
    <p role="status">{status}</p>
  </form></main>;
}
`,
};
