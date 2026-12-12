import { type ModuleDefinition, text, unique } from './definition.js';
export const definition: ModuleDefinition = {
  name: 'settings',
  version: 1,
  depends: ['roles'],
  resources: { settings: { name: unique, value: text } },
  files: {
    'schema.ts': String.raw`import { ensure } from '../input.ts';
export const defaults = {
  name:'My restaurant', logo:'', palette:'#154f43', font:'system-ui', theme:'light', navigation:'sidebar'
};
export type Settings = typeof defaults;
export type Key = keyof Settings;
export function key(value:string):Key {
  ensure(Object.hasOwn(defaults,value));
  return value as Key;
}
export function validate(field: Key, value: unknown) {
  ensure(typeof value==='string' && !/[\x00-\x1f]/.test(value));
  if(field==='name') ensure(value.trim() && value.length<=80);
  if(field==='palette') ensure(/^#[a-f0-9]{6}$/i.test(value));
  if(field==='font') ensure(['system-ui','serif','monospace'].includes(value));
  if(field==='theme') ensure(['light','dark','system'].includes(value));
  if(field==='navigation') ensure(['top','sidebar','compact'].includes(value));
  if(field==='logo'&&value) {
    ensure(value.length<=1024 && /^(https:\/\/[a-z0-9]|\/[a-z0-9])/i.test(value) && !value.includes('\\'));
    const url=URL.parse(value,'https://localhost');
    ensure(url && !url.username && !url.password);
  }
  return value;
}
`,
    'index.ts': String.raw`import { rows, put, remove } from '../db.ts';
import { owner, text } from '../input.ts';
import type { Routes, DB, Context } from '../types.ts';
import { defaults, key, validate, type Settings } from './schema.ts';
async function read(db:DB) {
  const result:Settings={...defaults};
  for(const row of await rows<{name:string;value:string}>(db,'settings'))
    result[key(row.name)] = validate(key(row.name),row.value);
  return result;
}
async function update(c:Context,reset=false){
  owner(c);
  const name=key(text(c.body,'name'));
  if(reset)await remove(c.db,'settings','name',name);
  else await put(c.db,'settings',{name,value:validate(name,c.body.value)},'name');
  c.target=name;
  return read(c.db);
}
export const routes: Routes={
  'GET public': async c=>{
    const {name,logo,palette,font,theme}=await read(c.db);
    return {name,logo,palette,font,theme};
  },
  'GET list':async c=>{owner(c);return read(c.db);},
  'POST save':c=>update(c),
  'POST reset':c=>update(c,true)
};
`,
  },
  page: String.raw`'use client';
import { useEffect, useState } from 'react';
const labels=['name','logo','palette','font','theme','navigation'];
const options:Record<string,string[]>={font:['system-ui','serif','monospace'],theme:['system','light','dark'],navigation:['top','sidebar','compact']};
export default function Branding(){
  const [data,set]=useState<Record<string,string>>({});
  const [status,message]=useState('Loading…'), [logo,setLogo]=useState('');
  async function request(action:string,name?:string){
    const r=await fetch('/api/_modules/settings/'+action,name?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,value:data[name]})}:{});
    if(!r.ok){message('Check your access and input');return;}
    const result=await r.json();setLogo(result.data.logo);
    set(old=>name?{...old,[name]:result.data[name]}:result.data);message(name?'Saved':'');
  }
  useEffect(()=>{void request('list').catch(()=>message('Check your connection'));},[]);
  if(!data.palette)return <main><h1>Appearance</h1><p role="status">{status}</p></main>;
  const dark=data.theme==='dark';
  return <main><h1>Appearance</h1><p role="status">{status}</p>
    <section aria-label="Preview" style={{fontFamily:data.font,background:dark?'#111':'white',color:dark?'white':'#111',borderTop:'8px solid '+data.palette}}>
      {logo&&<img alt="Logo" src={logo} referrerPolicy="no-referrer" style={{maxWidth:160,maxHeight:80}}/>}
      <h2>{data.name}</h2><p>Menu · {data.navigation}</p>
    </section>
    {labels.map(k=><div key={k}><label>{k} {options[k]?
      <select value={data[k]??''} onChange={e=>set({...data,[k]:e.target.value})}>{options[k].map(x=><option key={x}>{x}</option>)}</select>:
      <input type={k==='palette'?'color':'text'} value={data[k]??''} onChange={e=>set({...data,[k]:e.target.value})}/>}</label>
      <button onClick={()=>request('save',k)}>Save {k}</button>
      <button onClick={()=>request('reset',k)}>Reset {k}</button></div>)}
  </main>;
}
`,
};
