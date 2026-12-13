import { type ModuleDefinition, text, unique, relation } from './definition.js';
export const definition: ModuleDefinition = {
  name: 'roles',
  version: 2,
  depends: ['auth'],
  resources: {
    departments: { name: unique },
    roles: { name: unique },
    memberships: {
      account: relation('accounts'),
      role: relation('roles'),
      department: relation('departments'),
    },
    permissions: { role: relation('roles'), code: text },
  },
  files: {
    'policy.ts': String.raw`import type {DB, Identity} from '../types.ts';
import { table } from '../db.ts';
export const permissions = [
  'audit.read','audit.purge','files.read','files.write',
  'notifications.send','notifications.deliver',
  'reports.read','reports.write','inventory.read','inventory.write'
] as const;
export type Permission = typeof permissions[number];
export type Grant = {department:string; role:string; permission:string};
export async function matrix(db:DB, account:string) {
  const statement = 'SELECT d.name AS department,r.name AS role,p.code AS permission FROM '
    +table(db,'memberships')+' m JOIN '+table(db,'departments')+' d ON m.department=d.id '
    +'JOIN '+table(db,'roles')+' r ON m.role=r.id JOIN '+table(db,'permissions')+' p ON p.role=r.id '
    +'JOIN '+table(db,'accounts')+' a ON a.id=m.account '
    +'WHERE a.id=$1 AND a.active=1 ORDER BY d.name, r.name, p.code';
  return (await db.query<Grant>(statement,[account])).rows;
}
export async function authorize(db:DB, user:Identity, code:string, department:string) {
  return (await matrix(db,user.id)).some(g=>g.permission===code && g.department===(department||'global'));
}
`,
    'membership.ts': String.raw`import { first, put, table } from '../db.ts';
import { ensure, owner, text } from '../input.ts';
import type { Context } from '../types.ts';

export async function assign(c:Context) {
  owner(c);
  const account=await first<{id:string;active:number}>(c.db,'accounts','username',text(c.body,'username'));
  const department=await first<{id:string}>(c.db,'departments','name',text(c.body,'department'));
  const names=c.body.roles;
  ensure(account?.active&&department&&Array.isArray(names)&&names.length<=40);
  const roles=[...new Set<unknown>(names)];
  const sql='DELETE FROM '+table(c.db,'memberships')+' WHERE account=$1 AND department=$2';
  await c.db.query(sql,[account.id,department.id]);
  for(const name of roles){
    ensure(typeof name==='string');
    const role=await first<{id:string}>(c.db,'roles','name',name);
    ensure(role,400,'Unknown role.');
    await put(c.db,'memberships',{account:account.id,role:role.id,department:department.id});
  }
  c.target=account.id;
  return {roles};
}
`,
    'index.ts': String.raw`import type { Routes } from '../types.ts';
import { ensure, text, owner, user } from '../input.ts';
import { put, remove, rows, first } from '../db.ts';
import { matrix } from './policy.ts';
import { assign } from './membership.ts';
import { subject } from './subject.ts';
import { catalog } from './catalog.ts';
export const routes:Routes={
  'POST department': async c=>{
    owner(c); const name=text(c.body,'name');
    ensure(!await first(c.db,'departments','name',name),409);
    c.target=await put(c.db,'departments',{name});
    return {id:c.target,name};
  },
  'POST role': async c=>{
    owner(c); const name=text(c.body,'name'),codes=c.body.permissions;
    const allowed=catalog(c).permissions;
    ensure(Array.isArray(codes)&&codes.length<=allowed.length);
    ensure(codes.every(p=>typeof p==='string' && allowed.includes(p)));
    const role=await put(c.db,'roles',{name},'name');
    await remove(c.db,'permissions','role',role);
    for(const code of new Set(codes))await put(c.db,'permissions',{role,code});
    c.target=role; return {id:role,name};
  },
  'POST assign':assign,
  'GET matrix':async c=>matrix(c.db,c.body.username?await subject(c):user(c).id),
  'GET list':async c=>{owner(c);return {departments:await rows(c.db,'departments'),roles:await rows(c.db,'roles'), memberships:await rows(c.db,'memberships'),grants:await rows(c.db,'permissions'),...catalog(c)};},
};
`,
    'catalog.ts': String.raw`import type {Context} from '../types.ts';
import {permissions} from './policy.ts';
export function catalog(c: Context){
  if(!c.access)return {permissions:[...permissions] as string[],routes:[]};
  const routes=[...c.effects.routes??[], ...c.access.routes??[]];
  const codes=permissions.filter(code=>!code.startsWith('audit.'));
  return {permissions:[...codes,'admin.access','admin.graph',...routes.map(r=>r.code)],routes};
}
`,
    'subject.ts': String.raw`import type { Context } from '../types.ts';
import { owner, text, ensure } from '../input.ts';
import { first } from '../db.ts';
export async function subject(c:Context) {
  owner(c);
  const account=await first<{id:string}>(c.db,'accounts','username',text(c.body,'username'));
  ensure(account,404);
  return account.id;
}
`,
  },
  page: String.raw`'use client';
import {useState,type FormEvent} from 'react';
export default function Access(){
  const [status,setStatus]=useState('');
  async function send(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget;
    const data=new FormData(form);
    const body:Record<string,unknown>=Object.fromEntries(data);
    for(const key of ['roles','permissions'])if(data.has(key))body[key]=String(data.get(key)).split(',').map(x=>x.trim()).filter(Boolean);
    try{
      const r=await fetch('/api/_modules/roles/'+form.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      setStatus(r.ok?'Changes saved.':'Check your permissions and inputs.');
    }catch{setStatus('Connection failed');}
  }
  return <main><h1>Team access</h1>
    <form id="department" onSubmit={send}><label>Department <input name="name" required /></label><button>Create</button></form>
    <form id="role" onSubmit={send}><label>Role <input name="name" required /></label>
      <label>Permissions <input name="permissions" placeholder="inventory.read, inventory.write"/></label><button>Save role</button></form>
    <form id="assign" onSubmit={send}><label>Username <input name="username" required/></label>
      <label>Department <input name="department" required/></label>
      <label>Roles <input name="roles" placeholder="Waiter, Cashier"/></label><button>Replace roles</button></form>
    <p role="status">{status}</p><a href="/api/_modules/roles/list">Available permissions</a>
  </main>;
}
`,
};
