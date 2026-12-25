import ts from 'typescript';
import type { IRResource } from './ir-schema.js';
import { successStatus } from './ir-validation.js';
import type { FieldType } from './model.js';
import type { PublicContract } from './public-contract.js';
const q = (key: string) => JSON.stringify(key);
const type = (t: FieldType, nullable?: boolean) =>
  (t === 'integer' ? 'number' : t === 'boolean' ? 'boolean' : 'string') +
  (nullable ? ' | null' : '');
const shape = (entries: string[]) =>
  entries.length ? '{ ' + entries.join('; ') + ' }' : 'Record<string, never>';

export function databaseTypes(model: { resources: readonly Pick<IRResource, 'id' | 'fields'>[] }) {
  return (
    'export interface DatabaseRows {\n' +
    model.resources
      .map(
        (r) =>
          q(r.id) +
          ': ' +
          shape(
            Object.entries(r.fields).map(
              ([key, f]) => q(key) + ': ' + type(f.type, !f.primary && !f.required),
            ),
          ) +
          ';',
      )
      .join('\n') +
    '\n}\n'
  );
}

function publicTypes(contract: PublicContract) {
  const rows: string[] = [],
    methods: string[] = [];
  let usesUpdate = false;
  for (const [id, r] of Object.entries(contract.resources)) {
    const fields = Object.entries(r.fields),
      writable = fields.filter(([, f]) => f.writable);
    const row = shape(fields.map(([key, f]) => q(key) + ': ' + type(f.type, f.nullable)));
    const create = shape(
      writable.map(
        ([key, f]) => q(key) + (f.nullable ? '?' : '') + ': ' + type(f.type, f.nullable),
      ),
    );
    const sort = fields.filter(([, f]) => f.sort).flatMap(([key]) => [q(key), q('-' + key)]);
    const query = shape([
      'limit?: number',
      'offset?: number',
      ...(sort.length ? ['sort?: ' + sort.join(' | ')] : []),
      ...fields
        .filter(([, f]) => f.filter)
        .map(([key, f]) => q('filter.' + key) + '?: ' + type(f.type)),
    ]);
    const ref = 'Resources[' + q(id) + ']';
    const custom = Object.entries(r.operations).filter(
      ([op]) => !['list', 'read', 'create', 'update', 'delete'].includes(op),
    );
    const actions = shape(
      custom.map(
        ([op, s]) =>
          q(op) +
          ': ' +
          (s.input
            ? shape(
                Object.entries(s.input).map(
                  ([key, f]) => q(key) + (f.required ? '' : '?') + ': ' + type(f.type, !f.required),
                ),
              )
            : 'Record<string, unknown>'),
      ),
    );
    const relations = shape(
      fields.flatMap(([key, f]) => (f.references ? [q(key) + ': ' + q(f.references)] : [])),
    );
    const members = ['row: ' + row, 'relations: ' + relations];
    if (Object.hasOwn(r.operations, 'create')) members.push('create: ' + create);
    if (Object.hasOwn(r.operations, 'update')) {
      if (writable.length) usesUpdate = true;
      members.push('update: ' + (writable.length ? 'AtLeastOne<' + create + '>' : 'never'));
    }
    if (Object.hasOwn(r.operations, 'list')) members.push('query: ' + query);
    if (custom.length) members.push('actions: ' + actions);
    rows.push(q(id) + ': ' + shape(members));
    const operations = Object.entries(r.operations).map(([op, s]) => {
      const args = ['signal?: AbortSignal'];
      if (s.path.includes('/:id')) args.push('id: string');
      if (op === 'list') args.push('query?: ' + ref + '["query"]');
      if (op === 'create' || op === 'update') args.push('input: ' + ref + '[' + q(op) + ']');
      else if (s.method === 'POST') args.push('input: ' + ref + '["actions"][' + q(op) + ']');
      const result =
        op === 'delete'
          ? 'void'
          : op === 'list'
            ? 'Page<Partial<' + ref + '["row"]>>'
            : '{data: Partial<' + ref + '["row"]>}';
      return (
        q(op) +
        '(args' +
        (op === 'list' ? '?' : '') +
        ': ' +
        shape(args) +
        '): Promise<' +
        result +
        '>'
      );
    });
    methods.push(q(id) + ': ' + (operations.length ? shape(operations) : 'Record<never, never>'));
  }
  return [
    ...(usesUpdate
      ? [
          'type AtLeastOne<T> = { [K in keyof T]-?: Required<Pick<T, K>> & Partial<Omit<T, K>> }[keyof T];',
        ]
      : []),
    'export interface Page<T> { data: T[]; page: {limit:number; offset:number; hasMore:boolean} }',
    'export interface Resources {',
    ...rows,
    '}',
    'export interface Client {',
    ...methods,
    '}',
    'export type Input<R extends keyof Client, O extends keyof Client[R]> = Client[R][O] extends (args: infer A) => unknown ? NonNullable<A> : never;',
    'export type Result<R extends keyof Client, O extends keyof Client[R]> = Client[R][O] extends (...args: never[]) => Promise<infer T> ? T : never;',
  ].join('\n');
}

export function clientArtifacts(contract: PublicContract) {
  const resources = Object.fromEntries(
    Object.entries(contract.resources).map(([id, resource]) => [
      id,
      {
        fields: resource.fields,
        operations: Object.fromEntries(
          Object.entries(resource.operations).map(([name, op]) => [
            name,
            { method: op.method, path: op.path, input: op.input, success: successStatus(name) },
          ]),
        ),
      },
    ]),
  );
  const source =
    publicTypes(contract) +
    '\n' +
    'const resources: Record<string, Spec> = ' +
    JSON.stringify(resources, null, 2) +
    ';\n' +
    runtime;
  const compilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext };
  const js = ts.transpileModule(source, { compilerOptions });
  const declarations = ts.transpileDeclaration(source, {
    compilerOptions,
    reportDiagnostics: true,
  });
  if (declarations.diagnostics?.length)
    throw new Error(
      'Could not emit client declarations: ' +
        declarations.diagnostics
          .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))
          .join(' '),
    );
  return {
    'client.ts': source,
    'client.mjs': js.outputText,
    'client.d.mts': declarations.outputText,
  };
}

const runtime = String.raw`
type Row = Record<string, unknown>;
type Field = { type: string; nullable?: boolean; required?: boolean; writable?: boolean; filter?: boolean; sort?: boolean; references?:string };
type Operation = { path: string; method: string; success: 200 | 201 | 204; input?: Record<string,Field> };
type Spec = { fields: Record<string,Field>; operations: Record<string,Operation> };
export type ClientOptions = {baseUrl: string; mount?: string; headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>); fetch?: typeof fetch};
export class ApiError extends Error {
  readonly status:number;
  constructor(status:number, message:string) {
    super(message);
    this.status=status;
  }
}
function invalid(path:string):never { throw new TypeError('Invalid API value at '+path); }
function object(value:unknown,path:string):Row {
 if(value===null||typeof value!=='object'||Array.isArray(value)||
   ![Object.prototype,null].includes(Object.getPrototypeOf(value) as object|null))invalid(path);
 return value as Row;
}
function only(value:Row,names:string[],path:string):void {
 for(const key of Object.keys(value))if(!names.includes(key))invalid(path+'.'+key);
}
function scalar(value:unknown,f:Field,key:string,output=false):void {
 if(value===null&&(f.nullable??!f.required))return;
 if(f.type==='text'&&typeof value==='string')return;
 if(f.type==='boolean'&&typeof value==='boolean')return;
 if(f.type==='integer'&&typeof value==='number'&&Number.isInteger(value)&&value>=-2147483648&&value<=2147483647)return;
 if(f.type==='uuid'&&typeof value==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value))return;
 if(f.type==='timestamp'&&typeof value==='string'&&/^\d{4}-\d\d-\d\dT/.test(value)&&Number.isFinite(Date.parse(value))){
  if(output && new Date(value).toISOString()!==value)invalid(key);
  return;
 }
 invalid(key);
}
function fields(value:unknown,schema:Record<string,Field>,mode:'full'|'create'|'update'|'partial'|'action'):Row {
 const data=object(value,'record');
 only(data,Object.keys(schema),'record');
 for(const [key,f] of Object.entries(schema)){
  if(Object.hasOwn(data,key))scalar(data[key],f,key,mode==='full'||mode==='partial');
  else if(mode==='full'||(mode==='create'&&!f.nullable)||(mode==='action'&&f.required))invalid(key);
 }
 return data;
}
function get<T>(map:Record<string,T>,key:string):T {
 if(!Object.hasOwn(map,key))invalid(key);
 return map[key]!;
}
export function decodeRow<R extends keyof Resources>(resource:R,value:unknown):Resources[R]['row'] {
 return fields(value,get(resources,resource).fields,'full') as Resources[R]['row'];
}
function pagination(key:string,n:unknown):asserts n is number {
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0||(key==='limit'&&(n<1||n>100)))invalid(key);
}
function query(spec:Spec,value:unknown):Row {
 const data=object(value,'query');
 for(const [key,v] of Object.entries(data)){
  if(key==='offset'||key==='limit')pagination(key,v);
  else if(key==='sort'&&typeof v==='string'&&get(spec.fields,v.replace(/^-/,'')).sort)continue;
  else if(key.startsWith('filter.')&&get(spec.fields,key.slice(7)).filter)scalar(v,{...get(spec.fields,key.slice(7)),nullable:false},key);
  else invalid(key);
 }
 return data;
}
function request(spec:Spec,name:string,value:unknown):Row {
 const operation=get(spec.operations,name);
 const args=object(value,'arguments');
 const allowed=['signal'];
 if(operation.path.includes('/:id')){
  allowed.push('id');
  scalar(args['id'],{type:'uuid',required:true},'id');
 }
 if(name==='list'){
   allowed.push('query');
   if(args['query']!==undefined)query(spec,args['query']);
 }
 if(['POST','PATCH'].includes(operation.method)) {
  allowed.push('input');
  const input=object(args['input'],'input');
  if(name==='create'||name==='update'){
   if(name==='update'&&!Object.keys(input).length)invalid('input');
   fields(input,Object.fromEntries(Object.entries(spec.fields).filter(([,f])=>f.writable)),name==='create'?'create':'update');
  }else if(operation.input)fields(input,operation.input,'action');
 }
 only(args,allowed,'arguments');
 return args;
}
export function decodeInput<R extends keyof Client,O extends keyof Client[R] & string>(resource:R,name:O,value:unknown):Input<R,O>{
 return request(get(resources,resource),name,value) as Input<R,O>;
}
function decode(spec:Spec,name:string,value:unknown):unknown {
 get(spec.operations,name);
 if(name==='delete')return value===undefined?undefined:invalid('delete');
 const data=object(value,'response');
 only(data,name==='list'?['data','page']:['data'],'response');
 if(name!=='list')return {data:fields(data['data'],spec.fields,'partial')};
 const page=object(data['page'],'page');
 only(page,['limit','offset','hasMore'],'page');
 pagination('limit',page['limit']);
 pagination('offset',page['offset']);
 if(typeof page['hasMore']!=='boolean'||!Array.isArray(data['data'])||
   data['data'].length>page['limit']||(page['hasMore']&&data['data'].length!==page['limit']))invalid('page');
 return {data:data['data'].map((row:unknown)=>fields(row,spec.fields,'partial')),page};
}
export function decodeResponse<R extends keyof Client,O extends keyof Client[R] & string>(resource:R,name:O,value:unknown):Result<R,O>{
 return decode(get(resources,resource),name,value) as Result<R,O>;
}
export function decodeError(value:unknown):{error:string}{
 const envelope=object(value,'error');
 only(envelope,['error'],'error');
 const message=envelope['error'];
 return {error:typeof message==='string'?message:invalid('error')};
}
export function createClient({baseUrl,mount,headers={},fetch:send=globalThis.fetch}:ClientOptions):Client {
 if(mount!==undefined&&(typeof mount!=='string'||mount.length>256||!/^\/(?:[\w-]+(?:\/[\w-]+)*\/?)?$/.test(mount)))invalid('mount');
 const prefix=mount?.replace(/\/$/,'')??'';
 const client=Object.fromEntries(Object.entries(resources).map(([id,spec])=>[id,
  Object.fromEntries(Object.entries(spec.operations).map(([name,op])=>[name,async(raw:unknown={})=>{
   const args=request(spec,name,raw);
   const url=new URL(prefix+op.path.replace('/:id','/'+encodeURIComponent(String(args['id']))),baseUrl);
   if(name==='list')for(const [key,v] of Object.entries(query(spec,args['query']??{})))url.searchParams.set(key,String(v));
   const init:RequestInit={method:op.method};
   if(args['signal']!==undefined)init.signal=args['signal'] as AbortSignal;
   const h=new Headers(typeof headers==='function'?await headers():headers);
   init.headers=h;
   if(['POST','PATCH'].includes(op.method)){
    h.set('content-type','application/json');
    init.body=JSON.stringify(args['input']);
   }
   const response=await send(url,init);
   if(!response.ok){
    const error=await response.json().then(decodeError).catch(()=>({error:'HTTP '+response.status}));
    throw new ApiError(response.status,error.error);
   }
   if(response.status!==op.success)invalid('status');
   return decode(spec,name,response.status===204?undefined:await response.json());
  }]))
 ]));
 return client as unknown as Client;
}
`;
