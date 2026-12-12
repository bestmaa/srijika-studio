import { type ModuleDefinition, text, unique, relation, integer } from './definition.js';
export const definition: ModuleDefinition = {
  name: 'file-upload',
  version: 1,
  depends: ['roles'],
  resources: {
    uploads: { object_key: unique, mime: text, size: integer, published: integer },
    file_links: { name: unique, upload: relation('uploads') },
  },
  files: {
    'store.ts': String.raw`import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { ensure } from '../input.ts';

export interface ObjectStore {
  write(key:string, bytes:Uint8Array): Promise<void>;
  read(key:string): Promise<Uint8Array>;
  delete(key:string): Promise<void>;
}
function local() {
  const root=process.env.SRIJIKA_FILE_ROOT;
  ensure(root && isAbsolute(root),503,'Configure a private file directory.');
  const path=(key:string)=>{
    ensure(/^[0-9a-f-]{36}$/.test(key));
    return join(root,key);
  };
  return {
    async write(key:string,bytes:Uint8Array){
      await mkdir(root,{recursive:true,mode:0o700});
      await writeFile(path(key),bytes,{flag:'wx',mode:0o600});
    },
    read:(key:string)=>readFile(path(key)),
    delete:(key:string)=>rm(path(key),{force:true})
  } satisfies ObjectStore;
}
let current:ObjectStore|undefined;
export function useStore(store:ObjectStore){ current=store; }
export function storage():ObjectStore { return current??local(); }
`,
    'metadata.ts': String.raw`import { first } from '../db.ts';
import { ensure, text } from '../input.ts';
import type { Context } from '../types.ts';
export type FileRef={id:string;mime:string;size:number;published:number};
export type Stored=FileRef & {object_key:string};
export function id(c:Context){
  const value=text(c.body,'id');
  ensure(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value));
  return value;
}
export async function file(c:Context) {
  const row=await first<Stored>(c.db,'uploads','id',id(c));
  ensure(row,404);
  return row;
}
export function decode(c:Context){
  const encoded=text(c.body,'base64',700000);
  const bytes=Buffer.from(encoded,'base64');
  ensure(bytes.length>0 && bytes.length<=524288,413);
  ensure(bytes.toString('base64')===encoded);
  const mime=text(c.body,'mime');
  if(mime==='image/png') ensure(bytes.length>32 && bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a',415);
  else {
    ensure(mime==='text/plain' && !bytes.includes(0) && Buffer.from(bytes.toString('utf8')).equals(bytes),415);
  }
  return {bytes,mime};
}
`,
    'write.ts': String.raw`import { randomUUID } from 'node:crypto';
import { first, put } from '../db.ts';
import { ensure, requireAccess, owner } from '../input.ts';
import type { Context } from '../types.ts';
import { file, decode, type FileRef } from './metadata.ts';
import { storage } from './store.ts';

export async function write(c:Context,replace=false):Promise<FileRef>{
  await requireAccess(c,'files.write');
  const original=replace?await file(c):null;
  const id=original?.id??randomUUID();
  ensure(!await first(c.db,'file_links','upload',id),409,'Release file references first.');
  const {bytes,mime}=decode(c);
  const published=c.body.published??!!original?.published;
  ensure(typeof published==='boolean');
  if(published||original?.published)owner(c);
  ensure(!published||mime==='image/png',400,'Only PNG images can be public.');
  const object_key=randomUUID();
  const store=storage();
  c.effects.afterRollback(()=>store.delete(object_key));
  await store.write(object_key,bytes);
  const data={id,size:bytes.length,mime,published:Number(published)};
  c.target=await put(c.db,'uploads',{...data,object_key},'id');
  if(original)c.effects.afterCommit(()=>store.delete(original.object_key));
  return data;
}
`,
    'index.ts': String.raw`import { first, remove, put } from '../db.ts';
import { ensure, requireAccess, owner, text } from '../input.ts';
import type { Routes, Context } from '../types.ts';
import { file } from './metadata.ts'; import { read } from './read.ts';
import { write } from './write.ts';
import { storage } from './store.ts';
async function link(c:Context,attach:boolean){
  await requireAccess(c,'files.write');
  const item=await file(c), reference=text(c.body,'reference');
  const name=JSON.stringify([item.id,reference]);
  if(attach)await put(c.db,'file_links',{name,upload:item.id},'name');
  else await remove(c.db,'file_links','name',name);
  c.target=item.id;
  return {attached:attach};
}
export const routes:Routes={
 'POST upload': c=>write(c), 'POST replace':c=>write(c,true),
 'POST attach':c=>link(c,true), 'POST detach':c=>link(c,false),
 'POST delete':async c=>{
   await requireAccess(c,'files.write'); const item=await file(c);
   if(item.published)owner(c);
   ensure(!await first(c.db,'file_links','upload',item.id),409,'Release file references first.');
   await remove(c.db,'uploads','id',item.id); c.target=item.id;
   c.effects.afterCommit(()=>storage().delete(item.object_key));
   return {removed:true};
 },
 'GET content':read
};
`,
    'read.ts': String.raw`import { ensure, requireAccess } from '../input.ts';
import type { Context } from '../types.ts';
import { file } from './metadata.ts';
import { storage } from './store.ts';
export async function read(c:Context) {
  const item=await file(c);
  if(!item.published)await requireAccess(c,'files.read');
  const bytes=await storage().read(item.object_key);
  ensure(item.size===bytes.length,503);
  return new Response(new Uint8Array(bytes),{headers:{
    'X-Content-Type-Options':'nosniff',
    'Content-Type':item.mime,
    'Content-Disposition':item.published?'inline':'attachment'
  }});
}
`,
  },
};
