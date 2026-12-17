export const fileProviders = {
  'provider.ts': String.raw`export {check, FileError, validate, type FileProvider, type FileOptions} from './contract.ts';
export {checked} from './chunks.ts';
`,
  'chunks.ts': String.raw`import {check, FileError, type FileOptions} from './contract.ts';

async function* bounded(source:AsyncIterable<Uint8Array>,o:FileOptions) {
  let size=0;
  check(o);
  for await(const part of source) {
    check(o);
    if(!(part instanceof Uint8Array))throw new FileError(503);
    size+=part.byteLength;
    if(size>o.limit)throw new FileError(413);
    for(let i=0;i<part.length;i+=65536) {
      check(o);
      yield part.subarray(i,i+65536);
    }
  }
  check(o);
  if(!size)throw new FileError(413);
}
export async function* checked(source:AsyncIterable<Uint8Array>,o:FileOptions) {
  try {yield* bounded(source,o);}
  catch(error){
    check(o);
    throw error instanceof FileError ? error : new FileError(503);
  }
}
`,
  'disk.ts': String.raw`import { mkdir, lstat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { FileError, validate, type FileOptions } from './provider.ts';

export async function path(root:string,key:string,o:FileOptions,create=false) {
  validate(key,o);
  if(!isAbsolute(root)) throw new FileError(503);
  if(create) await mkdir(root,{recursive:true,mode:0o700});
  const base=resolve(root);
  const dir=await lstat(base);
  if(!dir.isDirectory()||(process.platform!=='win32'&&(dir.mode&0o022)))throw new FileError(503);
  return join(base,key);
}
export async function inspect(file:string,o:FileOptions){
  const info=await lstat(file);
  if(!info.isFile()||info.nlink!==1)throw new FileError(503);
  if(!info.size||info.size>o.limit)throw new FileError(413);
  return info;
}
export function failure(error:unknown,o:FileOptions):FileError {
  if(o.signal?.aborted) return new FileError(499);
  if(error instanceof FileError)return error;
  const code=error instanceof Error && 'code' in error ? error.code : '';
  return new FileError(code==='ENOENT'?404:code==='EEXIST'?409:503);
}
`,
  'publish.ts': String.raw`import {randomUUID} from 'node:crypto';
import {open, link, unlink} from 'node:fs/promises';
import {checked,check,type FileOptions} from './provider.ts';

export async function publish(file:string,source:AsyncIterable<Uint8Array>,o:FileOptions) {
  const temp=file+'.'+randomUUID()+'.part';
  const handle=await open(temp,'wx',0o600);
  try {
    try {
      for await(const chunk of checked(source,o))await handle.writeFile(chunk);
      await handle.sync();
    } finally {
      await handle.close();
    }
    check(o);
    await link(temp,file);
  } finally {
    await unlink(temp);
  }
}
`,
  'download.ts': String.raw`import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {check, FileError, type FileOptions} from './provider.ts';
import {failure, inspect, path} from './disk.ts';

export async function* download(root:string,key:string,o:FileOptions) {
  try {
    const file=await path(root,key,o);
    const info=await inspect(file,o);
    const handle=await open(file,constants.O_RDONLY | (constants.O_NOFOLLOW??0));
    try{
      const opened=await handle.stat();
      if(opened.ino!==info.ino||opened.dev!==info.dev)throw new FileError(503);
      let remaining=info.size;
      for(;;){
        check(o);
        const part=new Uint8Array(Math.min(65536,remaining+1));
        const {bytesRead}=await handle.read(part);
        check(o);
        if(bytesRead>remaining||(!bytesRead && remaining))throw new FileError(503);
        if(!bytesRead)break;
        remaining-=bytesRead;
        yield part.subarray(0,bytesRead);
      }
    } finally { await handle.close(); }
  } catch(error) { throw failure(error,o); }
}
`,
  'local.ts': String.raw`import {unlink} from 'node:fs/promises';
import {check,type FileProvider} from './provider.ts';
import {failure, inspect, path} from './disk.ts';
import {download} from './download.ts';
import {publish} from './publish.ts';

export function local(root:string):FileProvider{
  return {
    async write(key,source,o){
      try{await publish(await path(root,key,o,true),source,o);}
      catch(error){throw failure(error,o);}
    },
    read:(key,o)=>download(root,key,o),
    async stat(key,o){
      try{const info=await inspect(await path(root,key,o),o); check(o);return {size:info.size};}
      catch(error){throw failure(error,o);}
    },
    async delete(key,o){
      try{const file=await path(root,key,o);check(o);await unlink(file);}
      catch(error){const problem=failure(error,o); if(problem.status!==404)throw problem;}
    }
  };
}
`,
  'contract.ts': String.raw`export type FileOptions = {limit:number;signal?:AbortSignal};
export interface FileProvider {
  write(key:string,source:AsyncIterable<Uint8Array>,options:FileOptions): Promise<void>;
  read(key:string,options:FileOptions): AsyncIterable<Uint8Array>;
  stat(key:string,options:FileOptions): Promise<{size:number}>;
  delete(key:string,options:FileOptions): Promise<void>;
}
export class FileError extends Error {
  readonly status:400|404|409|413|499|503;
  constructor(status:FileError['status']) {super('File operation failed.'); this.status=status;}
}
export function check(o:FileOptions) {
  if(o.signal?.aborted) throw new FileError(499);
  if(!Number.isSafeInteger(o.limit)||o.limit<1) throw new FileError(413);
}
export function validate(key:string,o:FileOptions) {
  check(o);
  if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key))throw new FileError(400);
}
`,
  'store.ts': String.raw`import {Problem} from '../input.ts';
import {local} from './local.ts';
import {bridge} from './bridge.ts';
import type {FileProvider} from './provider.ts';
export {FileError, type FileOptions, type FileProvider} from './provider.ts';
export interface ObjectStore {
  write(key:string, bytes:Uint8Array): Promise<void>;
  read(key:string): Promise<Uint8Array>;
  delete(key:string): Promise<void>;
}
let provider:FileProvider|undefined;
let legacy:ObjectStore|undefined;
export function useStore(store:ObjectStore){ legacy=store;provider=undefined; }
export function useProvider(store:FileProvider){ provider=store;legacy=undefined; }
export function storage(signal?:AbortSignal):ObjectStore {
  if(legacy)return legacy;
  const active=provider??local(process.env.SRIJIKA_FILE_ROOT??'');
  return bridge(active,{limit:524288,...(signal?{signal}:{})});
}
export async function writeObject(store:ObjectStore,key:string,bytes:Uint8Array) {
  const buffered=store===legacy;
  try { await store.write(key,bytes); } catch(error){
    if(error && typeof error==='object' && (('code' in error && error.code==='EEXIST')||
      ('status' in error && error.status===409))) throw new Problem(409,'Object already exists.');
    if(buffered)await store.delete(key);
    throw error;
  }
}
`,
  'bridge.ts': String.raw`import {Problem} from '../input.ts';
import {bytes,collect} from './buffers.ts';
import {FileError,validate,checked,type FileOptions,type FileProvider} from './provider.ts';

async function guard<T>(task:()=>Promise<T>,o:FileOptions):Promise<T>{
  try{return await task();}
  catch(error){
    const status=o.signal?.aborted?499:error instanceof FileError?error.status:503;
    throw new Problem(status,'File operation failed.');
  }
}
export function bridge(p:FileProvider,o:FileOptions){
  return {
    write:(key:string,data:Uint8Array)=>guard(async()=>{
      validate(key,o);
      await p.write(key,checked(bytes(data),o),o);
    },o),
    read:(key:string)=>guard(async()=>{
      validate(key,o);
      const {size}=await p.stat(key,o);
      if(!Number.isSafeInteger(size)||size<1||size>o.limit)throw new FileError(413);
      const data=await collect(p.read(key,o),o);
      if(data.length!==size)throw new FileError(503);
      return data;
    },o),
    delete:(key:string)=>guard(()=>p.delete(key,{limit:o.limit}),{limit:o.limit})
  };
}
`,
  'buffers.ts': String.raw`import type {FileOptions} from './contract.ts';
import {checked} from './chunks.ts';
export async function collect(source:AsyncIterable<Uint8Array>,o:FileOptions) {
  const chunks: Uint8Array[]=[];
  for await(const part of checked(source,o)) chunks.push(Uint8Array.from(part));
  return Buffer.concat(chunks);
}
export async function* bytes(data:Uint8Array) {yield data;}
`,
};
