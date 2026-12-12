import { type ModuleDefinition, text, unique, integer } from './definition.js';
export const definition: ModuleDefinition = {
  name: 'reporting',
  version: 1,
  depends: ['roles'],
  resources: {
    sales: {
      ticket: unique,
      department: text,
      currency: text,
      category: text,
      amount: integer,
      occurred: text,
    },
  },
  files: {
    'period.ts': String.raw`import { ensure, text } from '../input.ts';
import type { Row } from '../types.ts';
export const day=86400000;
export function date(s:string){
  const time=Date.parse(s+'T00:00:00Z');
  ensure(/^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===s);
  return time;
}
export function period(body:Row){
  const start=date(text(body,'start')),end=date(text(body,'end'));
  ensure(end>=start && end-start<366*day);
  const days=Array.from({length:(end-start)/day+1},(_,i)=>new Date(start+i*day).toISOString().slice(0,10));
  const zone=text(body,'zone');
  ensure(validZone(zone),400,'Unknown time zone.');
  const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
  return {days,start,end,label:(t:string)=>formatter.format(new Date(t))};
}
function validZone(name:string){
  try { new Intl.DateTimeFormat('en',{timeZone:name}); return true; }catch{return false;}
}
`,
    'data.ts': String.raw`import type {Context,Row} from '../types.ts';
import {ensure,text,number,requireAccess} from '../input.ts';
import {first,put} from '../db.ts';
import {date} from './period.ts';
export type Entry={id:string;ticket:string;department:string;currency:string;category:string;amount:number;occurred:string};
export function currency(body:Row){
  const code=text(body,'currency');ensure(/^[A-Z]{3}$/.test(code));return code;
}
export async function post(c:Context) {
  const department=text(c.body,'department');
  await requireAccess(c,'reports.write',department);
  const ticket=text(c.body,'ticket');
  const category=text(c.body,'category');
  ensure(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(category));
  const amount=number(c.body,'amount',-2147483648);
  const value=text(c.body,'occurred');
  ensure(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(value)&&Number.isFinite(Date.parse(value)));
  date(value.slice(0,10));
  const occurred=new Date(value).toISOString();
  ensure(!await first(c.db,'sales','ticket',ticket),409);
  c.target=await put(c.db,'sales',{ticket,department,category,amount,occurred,currency:currency(c.body)});
  return {id:c.target};
}
`,
    'summary.ts': String.raw`import type { Context } from '../types.ts';
import { ensure, text, requireAccess } from '../input.ts';
import { rows } from '../db.ts';
import { currency, type Entry } from './data.ts';
import { day, period } from './period.ts';
export type Total={label:string;currency:string;amount:string;count:number};

export async function summary(c:Context){
  const department=text(c.body,'department');
  await requireAccess(c,'reports.read',department);
  const code=currency(c.body), group=c.body.group??'day';
  ensure(group==='day'||group==='category');
  const {days,start,end,label}=period(c.body);
  const sql='WHERE department=$1 AND currency=$2 AND occurred>=$3 AND occurred<$4 ORDER BY occurred,id LIMIT 50001';
  const found=await rows<Entry>(c.db,'sales',sql,[department,code,new Date(start-day).toISOString(),new Date(end+2*day).toISOString()]);
  ensure(found.length<=50000,400,'Choose a smaller period.');
  const keys=new Set(days);
  const entries=found.filter(row=>keys.has(label(row.occurred))&&(c.body.category===undefined||row.category===c.body.category));
  const totals=new Map<string,Total>();
  const blank=(label:string)=>({label,currency:code,amount:'0',count:0});
  if(group==='day')for(const key of days)totals.set(key,blank(key));
  for(const row of entries){
    const key=group==='day'?label(row.occurred):row.category;
    const item=totals.get(key)??blank(key);
    item.amount=String(BigInt(item.amount)+BigInt(row.amount)); item.count++; totals.set(key,item);
  }
  return {entries,totals:[...totals.values()]};
}
`,
    'index.ts': String.raw`import { ensure } from '../input.ts';
import type { Routes, Context } from '../types.ts';
import { post } from './data.ts';
import { summary } from './summary.ts';
async function query(c:Context,kind:'totals'|'entries'|'csv'){
  const fields=['department','currency','start','end','zone','group','category','limit','offset'];
  ensure(Object.keys(c.body).every(k=>fields.includes(k)));
  const limit=Number(c.body.limit??50),offset=Number(c.body.offset??0);
  ensure(Number.isSafeInteger(limit)&&limit>=1&&limit<=200&&Number.isSafeInteger(offset)&&offset>=0);
  const result=await summary(c);
  if(kind==='csv'){
    const lines=['label,currency,amount,count',...result.totals.map(t=>[t.label,t.currency,t.amount,t.count].join(','))];
    return new Response(lines.join('\r\n')+'\r\n',{headers:{
      'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="sales.csv"'
    }});
  }
  const data=result[kind];
  return {rows:data.slice(offset,offset+limit),total:data.length};
}
export const routes:Routes={
 'POST entry':post,
 'GET summary':c=>query(c,'totals'),
 'GET entries':c=>query(c,'entries'),
 'GET export':c=>query(c,'csv')
};
`,
    'decode.ts': String.raw`import type {Total} from './summary.ts';
function row(value:unknown):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value);
}
export function decodeTotals(value:unknown): {rows:Total[];total:number} {
  if(!row(value)||!row(value.data)||!Array.isArray(value.data.rows)||
     !Number.isSafeInteger(value.data.total)||Number(value.data.total)<value.data.rows.length)
    throw new TypeError('Expected a report page.');
  const rows=value.data.rows.map((v:unknown):Total=>{
    if(!row(v)||typeof v.label!=='string'||typeof v.currency!=='string'||
       !/^[A-Z]{3}$/.test(v.currency)||typeof v.amount!=='string'||!/^[-]?\d+$/.test(v.amount)||
       !Number.isSafeInteger(v.count)||Number(v.count)<0)throw new TypeError('Expected a report row.');
    return {label:v.label,currency:v.currency,amount:v.amount,count:Number(v.count)};
  });
  return {rows,total:Number(value.data.total)};
}
`,
  },
  page: String.raw`'use client';
import {useState,type FormEvent} from 'react';
type Total={label:string;currency:string;amount:string;count:number};
export default function Daily(){
  const [totals,setTotals]=useState<Total[]>([]);
  const [status,message]=useState('');
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const params=new URLSearchParams();
    new FormData(e.currentTarget).forEach((v,k)=>params.set(k,String(v)));
    const r=await fetch('/api/_modules/reporting/summary?'+params);
    if(!r.ok){message('Check the period and access.');setTotals([]);return;}
    const result=await r.json();
    setTotals(result.data.rows); message('Showing '+result.data.rows.length+' of '+result.data.total+' days');
  }
  const max=Math.max(1,...totals.map(t=>Math.abs(Number(t.amount))));
  return <main><h1>Daily sales in minor units</h1><form onSubmit={submit}>
    <label>Department <input required name="department"/></label>
    <label>Currency <input name="currency" defaultValue="INR"/></label>
    <label>Time zone <input name="zone" defaultValue="Asia/Kolkata"/></label>
    <label>First day <input type="date" name="start" required/></label>
    <label>Last day <input type="date" name="end" required/></label>
    <button>Run report</button></form><p role="status">{status}</p>
    <ol>{totals.map(t=><li key={t.label}>{t.label} <meter aria-label="Magnitude" value={Math.abs(Number(t.amount))} max={max}/> {t.amount} {t.currency}</li>)}</ol>
  </main>;
}
`,
};
