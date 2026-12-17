import { type ModuleDefinition, relation, integer, text, unique } from './definition.js';
export const definition: ModuleDefinition = {
  name: 'notifications',
  version: 2,
  depends: ['roles'],
  resources: {
    notifications: {
      dedup: unique,
      recipient: relation('accounts'),
      message: text,
      created: text,
      seen: integer,
      delivery: text,
      attempts: integer,
    },
    subscriptions: { account: { ...relation('accounts'), unique: true }, enabled: integer },
  },
  files: {
    'outbox.ts': String.raw`import {first} from '../db.ts';
import type {Context,DB} from '../types.ts';
import type {Notice} from './queue.ts';
import {page} from './pending.ts';
export type Pending=Pick<Notice,'id'|'created'>;
type Publish=(item:Pending)=>Promise<void>;
let publish:Publish|undefined;
export function useOutbox(send:Publish){publish=send;}
export function enabled(){return !!publish;}
export function defer(c:Context,{id,created}:Pending){
  const send=publish;
  if(!send)return;
  c.effects.afterCommit(async()=>{
    try{await send({id,created});}
    catch{console.warn('Notification pending. Replay the outbox.');}
  });
}
export async function schedule(c:Context,id:string) {
  if(!publish)return;
  const item=await first<Notice>(c.db,'notifications','id',id);
  if(item?.delivery==='queued')defer(c,item);
}
export async function replayOutbox(db:DB,after=''):Promise<string|null>{
  if(!publish)throw new Error('Configure the outbox first.');
  const {items,next}=await page(db,after);
  for(const {id,created} of items)await publish({id,created});
  return next;
}
`,
    'pending.ts': String.raw`import {rows} from '../db.ts';
import {ensure} from '../input.ts';
import type {DB} from '../types.ts';
import type {Notice} from './queue.ts';
export async function page(db:DB,after:string){
  if(after)ensure(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(after));
  const filter=after?' AND id>$1':'';
  const items=await rows<Notice>(db,'notifications',"WHERE delivery='queued'"+filter+
    ' ORDER BY id LIMIT 100',after?[after]:[]);
  return {items,next:items.length===100?items[99]!.id:null};
}
`,
    'replay.ts': String.raw`import {ensure,text,requireAccess} from '../input.ts';
import type {Context} from '../types.ts';
import {page} from './pending.ts';
import {enabled,defer} from './outbox.ts';
export async function replay(c:Context){
  await requireAccess(c,'notifications.deliver');
  ensure(enabled(),503,'Configure the outbox first.');
  const after=Object.hasOwn(c.body,'after')?text(c.body,'after'):'';
  const {items,next}=await page(c.db,after);
  for(const item of items)defer(c,item);
  return {next,count:items.length};
}
`,
    'next.ts': String.raw`import {rows} from '../db.ts';
import {text, ensure} from '../input.ts';
import type {Context} from '../types.ts';
import type {Notice} from './queue.ts';

export async function next(c:Context){
  const id=Object.hasOwn(c.body,'id') ? text(c.body,'id') : null;
  if(id!==null)ensure(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id));
  const filter=id===null?' ORDER BY attempts,created,id':' AND id=$1';
  const [item]=await rows<Notice>(c.db,'notifications',
    "WHERE delivery='queued'"+filter+' LIMIT 1',id===null?[]:[id]);
  return item;
}
`,
    'queue.ts': String.raw`import {first,put} from '../db.ts';
import type {DB} from '../types.ts';
import {ensure} from '../input.ts';

export type Template={type:'status',order:string,status:string};
export type Notice={id:string;dedup:string;recipient:string;message:string;created:string;seen:number;delivery:string;attempts:number};
export function render(data:Template){
  return 'Order '+data.order+' is '+data.status;
}
export async function optedIn(db:DB,id:string){
  const prefs=await first<{enabled:number}>(db,'subscriptions','account',id);
  return prefs?.enabled!==0;
}
export async function enqueue(db:DB,recipient:string,event:string,data:Template){
  const dedup=JSON.stringify([recipient,event]);
  const existing=await first<Notice>(db,'notifications','dedup',dedup);
  const message=render(data);
  if(existing){ensure(existing.message===message,409);return existing.id;}
  if(!await optedIn(db,recipient))return null;
  return put(db,'notifications',{dedup,recipient,message,created:new Date().toISOString(),
    seen:0,delivery:'queued',attempts:0});
}
`,
    'worker.ts': String.raw`import {first,put} from '../db.ts';
import {next} from './next.ts';
import {requireAccess,ensure,text} from '../input.ts';
import type {Context} from '../types.ts';
import {optedIn,type Notice} from './queue.ts';

export type Provider = (recipient:string,message:string,idempotencyKey:string)=>Promise<void>;
let provider:Provider|undefined;
export function useDelivery(send:Provider){provider=send;}
export async function deliver(c:Context){
  await requireAccess(c,'notifications.deliver');
  ensure(provider,503,'Configure a delivery provider first.');
  const job=await next(c);
  if(!job)return {state:'idle'};
  const recipient=await first<{active:number}>(c.db,'accounts','id',job.recipient);
  if(!recipient?.active||!await optedIn(c.db,job.recipient))job.delivery='skipped';
  else try{await provider(job.recipient,job.message,job.id);job.delivery='sent';}
  catch{job.attempts++; if(job.attempts>=3)job.delivery='failed';}
  c.target=await put(c.db,'notifications',job,'id');
  return {id:job.id,state:job.delivery,attempts:job.attempts};
}
export async function retry(c:Context){
  await requireAccess(c,'notifications.deliver');
  const job=await first<Notice>(c.db,'notifications','id',text(c.body,'id'));
  ensure(job?.delivery==='failed',409);
  c.target=await put(c.db,'notifications',{...job,delivery:'queued',attempts:0},'id');
  return {id:job.id};
}
`,
    'send.ts': String.raw`import type {Context} from '../types.ts';
import {ensure,text,requireAccess} from '../input.ts';
import {first} from '../db.ts';
import {enqueue} from './queue.ts';
import {schedule} from './outbox.ts';
export async function send(c:Context){
    await requireAccess(c,'notifications.send');
    const account=await first<{id:string;active:number}>(c.db,'accounts','username',text(c.body,'username'));
    ensure(account?.active,404);
    const data={type:'status' as const,order:text(c.body,'order'),status:text(c.body,'status')};
    const id=await enqueue(c.db,account.id,text(c.body,'event'),data);
    if(id){c.target=id;await schedule(c,id);}return {id};
}
`,
    'index.ts': String.raw`import type {Routes} from '../types.ts';
import {ensure,text,user} from '../input.ts';
import {first,put,rows} from '../db.ts';
import {optedIn,type Notice} from './queue.ts';
import {deliver,retry} from './worker.ts';
import {send} from './send.ts';
import {replay} from './replay.ts';
export const routes:Routes={
  'POST send':send,
  'POST replay':replay,
  'GET inbox':async c=>(await rows<Notice>(c.db,'notifications','WHERE recipient=$1 ORDER BY created DESC,id LIMIT 200',[user(c).id]))
    .map(({id,created,message,seen})=>({id,created,message,seen:!!seen})),
  'POST read':async c=>{
    const item=await first<Notice>(c.db,'notifications','id',text(c.body,'id'));
    ensure(item&&item.recipient===user(c).id,404);
    if(!item.seen)c.target=await put(c.db,'notifications',{...item,seen:1},'id');return {seen:true};
  },
  'GET preferences':async c=>({enabled:await optedIn(c.db,user(c).id)}),
  'POST preferences':async c=>{
    const enabled=c.body.enabled;ensure(typeof enabled==='boolean');
    c.target=await put(c.db,'subscriptions',{account:user(c).id,enabled:Number(enabled)},'account');return {enabled};
  },
  'POST deliver':deliver,'POST retry':retry
};
`,
  },
  page: String.raw`'use client';
import { useEffect,useState } from 'react';
type Notice={id:string;message:string;created:string;seen:boolean};
const base='/api/_modules/notifications/';
export default function Inbox(){
  const [items,setItems]=useState<Notice[]>([]), [enabled,setEnabled]=useState<boolean>();
  const [status,setStatus]=useState('Loading…'), [busy,setBusy]=useState(false);
  async function load(action?:string,body?:object){
    setBusy(true);
    try{
      if(action&&!(await fetch(base+action,{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}})).ok)
        throw new Error();
      const [inbox,prefs]=await Promise.all([fetch(base+'inbox'),fetch(base+'preferences')]);
      if(!inbox.ok||!prefs.ok)throw new Error();
      setItems((await inbox.json()).data);setEnabled((await prefs.json()).data.enabled);setStatus('');
    }catch{setItems([]);setEnabled(undefined);setStatus('Unable to load inbox. Check your sign-in and retry.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{void load();},[]);
  return <main><h1>Inbox</h1><p role="status">{status}</p>
    <button disabled={busy} onClick={()=>load()}>Refresh</button>
    {enabled!==undefined&&<label><input type="checkbox" disabled={busy} checked={enabled}
      onChange={e=>{setEnabled(e.target.checked);void load('preferences',{enabled:e.target.checked});}}/>Receive new notifications</label>}
    {!status&&!items.length&&<p>No notifications yet.</p>}
    <ul>{items.map(i=><li key={i.id}><time>{i.created}</time> · {i.message}
      {!i.seen&&<button disabled={busy} onClick={()=>load('read',{id:i.id})}>Mark as read</button>}</li>)}</ul></main>;
}
`,
};
