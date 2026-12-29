export const common = {
  'types.ts': String.raw`export type Row = Record<string, unknown>;
export interface DB {
  readonly dialect?: 'sqlite';
  query<T extends Row>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>;
}
export type AccessRoute={method:string;path:string;code:string};
export interface Effects {
  routes?: readonly AccessRoute[];
  afterCommit(task: () => Promise<void>): void; afterRollback(task: () => Promise<void>): void;
}
export type Identity = { id: string; username: string; owner: boolean };
export interface Access {
  installation: (proof?:string)=>Promise<void>; clear: ()=>Promise<void>;
  routes?: readonly AccessRoute[];
}
export interface Options {
  access?: Access;
  identity?: (req: Request, db: DB) => Promise<Identity | null>;
  authorize?: (db: DB, user: Identity, permission: string, department: string) => Promise<boolean>;
  record?: (db: DB, actor: string, action: string, target: string, correlation: string) => Promise<void>;
}
export interface Context {
  access: Access | undefined; request: Request; db: DB; effects: Effects;
  body: Row; user: Identity | null;
  allowed: (permission: string, department?: string) => Promise<boolean>;
  target: string;
}
export type Routes = Record<string, (ctx: Context) => Promise<unknown>>;
`,
  'input.ts': String.raw`import type { Context, Row } from './types.ts';
export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export function ensure(ok: unknown, status = 400, message = 'Invalid request.'): asserts ok {
  if (!ok) throw new Problem(status, message);
}
export function text(row: Row, field: string, max = 128) {
  const value = row[field];
  ensure(typeof value === 'string' && value.trim() && value.length <= max && !/[\x00-\x1f]/.test(value),400,'Invalid '+field);
  return value;
}
export function number(row: Row, field: string, min = 0, max = 2147483647) {
  const value = row[field];
  ensure(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max);
  return value;
}
export function user(c: Context) { ensure(c.user, 401, 'Sign in first.'); return c.user; }
export function owner(c: Context) { const a=user(c); ensure(a.owner, 403, 'Owner required.'); return a; }
export async function requireAccess(c: Context, code: string, department = '') {
  const a = user(c);
  ensure(await c.allowed(code, department), 403, 'Permission required.');
  return a;
}
`,
  'db.ts': String.raw`import type { DB,Row } from './types.ts';
function ident(name: string) {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('Invalid column');
  return '"' + name + '"';
}
export function table(db: DB, name: string) {
  return db.dialect === 'sqlite' ? ident('srijika_data_'+name) : '"srijika_data".'+ident(name);
}
export async function rows<T extends Row>(db: DB, name: string, sql = '', values: unknown[] = []) {
  return (await db.query<T>('SELECT * FROM '+table(db,name)+' '+sql,values)).rows;
}
export async function first<T extends Row>(db: DB, name: string, key: string, value: unknown) {
  return (await rows<T>(db,name,'WHERE '+ident(key)+'=$1 LIMIT 1',[value]))[0];
}
export async function put(db: DB, name: string, row: Row, key?: string) {
  const names = Object.keys(row);
  const bind = names.map((_, i) => '$'+(i+1));
  const sql = 'INSERT INTO '+table(db,name)+' ('+names.map(ident)+') VALUES ('+bind+')';
  const changes = names.filter(k=>k!==key || names.length===1).map(k=>ident(k)+'=excluded.'+ident(k));
  const upsert = key ? ' ON CONFLICT ('+ident(key)+') DO UPDATE SET '+changes : '';
  const result = await db.query<{id:string}>(sql+upsert+' RETURNING id',Object.values(row));
  return result.rows[0]!.id;
}
export async function remove(db: DB, name: string, key: string, value: unknown) {
  await db.query('DELETE FROM '+table(db,name)+' WHERE '+ident(key)+'=$1',[value]);
}
`,
  'dispatch.ts': String.raw`import { randomUUID } from 'node:crypto';
import type { DB, Effects, Options, Routes, Context } from './types.ts';
import { ensure, Problem } from './input.ts';
import { input } from './request.ts';

export function router(modules: Record<string, Routes>, options: Options) {
  return async (request: Request, db: DB, effects: Effects) => {
    try {
      const { name, action, body } = await input(request);
      const routes = Object.hasOwn(modules,name) && modules[name];
      const key = request.method + ' ' + action;
      ensure(routes && Object.hasOwn(routes,key), 404, 'Unknown route.');
      const user = await options.identity?.(request,db) ?? null;
      const allowed = async (code: string, dept='') => !!user &&
        (user.owner || !!(await options.authorize?.(db,user,code,dept)));
      const ctx: Context = { access:options.access, request, db, effects, body, user, allowed, target: '' };
      if (options.access && name==='audit') ensure(user?.owner,403);
      const value = await routes[key]!(ctx);
      if (request.method === 'POST' && options.record && ctx.target)
        await options.record(db,name==='auth' && action==='sign-in' ? ctx.target : user?.id ?? 'setup',name+'.'+action,ctx.target,randomUUID());
      return value instanceof Response ? value : Response.json({data:value});
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      return Response.json({error:error.message},{status:error.status});
    }
  };
}
`,
  'request.ts': String.raw`import { ensure } from './input.ts';
import type { Row } from './types.ts';
export async function input(request: Request) {
  const url = new URL(request.url);
  const route = /^\/api\/_modules\/([a-z-]+)\/([a-z-]+)$/.exec(url.pathname);
  ensure(route,404);
  let body: Row = Object.fromEntries(url.searchParams);
  if (request.method === 'POST') {
    const origin = request.headers.get('origin');
    ensure(!origin || origin === (process.env.SRIJIKA_ORIGIN || url.origin),403);
    ensure(request.headers.get('content-type')?.split(';')[0] === 'application/json',415);
    const value: unknown = await request.json().catch(()=>null);
    ensure(value && typeof value === 'object' && !Array.isArray(value));
    body = value as Row;
  }
  return {name:route[1]!, action:route[2]!, body};
}
`,
};
export const server = `import { modules } from './src/shared/modules/index.ts';

export default {
  authenticate: () => null,
  policies: {},
  modules,
};
`;

export function registry(names: string[]) {
  const files = names.map(
    (name, i) => 'import { routes as r' + i + " } from './" + name + "/index.ts';",
  );
  const entries = names.map((name, i) => JSON.stringify(name) + ':r' + i);
  const include = (name: string, s: string) => (names.includes(name) ? [s] : []);
  const defaults = [
    ...include('auth', 'identity'),
    ...include('roles', 'authorize'),
    ...include('audit', 'record'),
    '...options',
  ];
  // Preserve locked registries from the original catalog while keeping larger ones within 28 lines.
  const factory =
    names.length > 10
      ? [
          'export const createModules = (options: Options = {}) =>',
          '  router({' + entries.join(', ') + '}, { ' + defaults.join(', ') + ' });',
        ]
      : [
          'export function createModules(options: Options = {}) {',
          '  return router({' + entries.join(', ') + '}, {',
          ...defaults.map((entry) => '    ' + entry + ','),
          '  });',
          '}',
        ];
  return [
    "import type { Options } from './types.ts';",
    "import { router } from './dispatch.ts';",
    ...files,
    ...include('auth', "import { identity } from './auth/session.ts';"),
    ...include('roles', "import { authorize } from './roles/policy.ts';"),
    ...include('audit', "import { record } from './audit/events.ts';"),
    ...factory,
    'export const modules = createModules();',
    "export type { Identity, Options, DB } from './types.ts';",
    "export { ensure } from './input.ts';",
    ...include('auth', 'export { identity };'),
    ...include('roles', "export { matrix } from './roles/policy.ts';"),
    '',
  ].join('\n');
}
