import { type ModuleDefinition, text, unique } from './definition.js';
export const definition: ModuleDefinition = {
  name: 'audit',
  version: 1,
  depends: ['roles'],
  resources: {
    activity: { actor: text, event: text, subject: text, created: text, correlation: unique },
  },
  files: {
    'events.ts': String.raw`import { first, put } from '../db.ts';
import type {DB} from '../types.ts';
import {ensure} from '../input.ts';

export type Event = {actor:string;event:string;subject:string;created:string;correlation:string};
export async function record(db:DB,actor:string,event:string,subject:string,correlation:string) {
  ensure([actor,event,subject,correlation].every(v=>/^[a-zA-Z0-9:_./-]{1,128}$/.test(v)));
  const previous=await first<Event>(db,'activity','correlation',correlation);
  if(previous) {
    ensure(previous.actor===actor && previous.event===event && previous.subject===subject,409);
    return;
  }
  const data:Event={actor,event,subject,created:new Date().toISOString(),correlation};
  await put(db,'activity',data);
}
`,
    'index.ts': String.raw`import type {Routes, Context} from '../types.ts';
import { rows, table } from '../db.ts';
import { text, number, requireAccess } from '../input.ts';
import type {Event} from './events.ts';

async function list(c:Context) {
  await requireAccess(c,'audit.read');
  const fields=['actor','event','subject','correlation'].filter(k=>c.body[k]!==undefined);
  const where=fields.map((k,i)=>k+'=$'+(i+1));
  const sql=(where.length?'WHERE '+where.join(' AND '):'')+' ORDER BY created DESC,id LIMIT 1000';
  const events=await rows<Event>(c.db,'activity',sql,fields.map(k=>text(c.body,k)));
  return events.map(({actor,event,subject,created,correlation})=>({actor,event,subject,created,correlation}));
}
export const routes:Routes={
  'GET list':list,
  'GET export':async c=>Response.json(await list(c),{headers:{'Content-Disposition':'attachment; filename="activity.json"'}}),
  'POST purge':async c=>{
    await requireAccess(c,'audit.purge');
    const days=number(c.body,'days',1,36500);
    const before=new Date(Date.now()-days*86400000).toISOString();
    await c.db.query('DELETE FROM '+table(c.db,'activity')+' WHERE created<$1',[before]);
    c.target='activity';
    return {before};
  }
};
`,
  },
  page: String.raw`'use client';
import { useState,type FormEvent } from 'react';
type Event={event:string;actor:string;subject:string;correlation:string;created:string};
export default function History(){
  const [items,setItems]=useState<Event[]>([]);
  const [status,setStatus]=useState(''), [filter,setFilter]=useState('');
  async function purge(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const days=Number(new FormData(e.currentTarget).get('days'));
    if(!window.confirm('Permanently remove activity older than '+days+' days?'))return;
    const r=await fetch('/api/_modules/audit/purge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({days})});
    if(!r.ok){setStatus('Purge denied. Check retention days and permissions.');return;}
    await list();
  }
  async function list(e?:FormEvent){
    e?.preventDefault();
    const r=await fetch('/api/_modules/audit/list'+filter);
    if(!r.ok){setItems([]);setStatus('Access denied');return;}
    setItems((await r.json()).data);setStatus('');
  }
  return <main><h1>Activity</h1><form onSubmit={list}>
    <label>Actor ID <input onChange={e=>setFilter(e.target.value?'?actor='+encodeURIComponent(e.target.value):'')}/></label>
    <button>Filter</button></form><p role="status">{status}</p>
    <a href={'/api/_modules/audit/export'+filter}>Download JSON</a>
    <form onSubmit={purge}><label>Days to keep <input required type="number" name="days" min="1" max="36500" defaultValue="365"/></label>
      <button>Delete older activity</button></form>
    <ol>{items.map(i=><li key={i.correlation}>{i.created} · {i.actor} · {i.event} · {i.subject}</li>)}</ol></main>;
}
`,
};
