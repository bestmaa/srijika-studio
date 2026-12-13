export const managedServer = String.raw`import type { RuntimeBindings } from '@srijika/cli/backend';
import { createModules } from './src/shared/modules/index.ts';
import { installation, clear, sessionActor, permitted, serviceActor } from './src/shared/access.ts';

const enabled = process.env.SRIJIKA_ADMIN_ENABLED !== 'false';
export default {
  authenticate: serviceActor,
  sessionActor,
  routeAccess: permitted,
  modules: createModules({ access: { installation, clear, routes: [] } }),
  ...(enabled && {
    admin: {
      allow: (actor: unknown) => permitted(actor, 'admin.access'),
      manage: (actor: unknown) => permitted(actor, 'owner'),
      graphApps: (actor: unknown) => permitted(actor, 'admin.graph') ? ['admin', 'seller', 'storefront'] as const : false as const,
    },
  }),
  policies: {
    reader: ({ actor }) => actor ? {} : false,
    editor: ({ actor }) => actor ? {} : false,
  },
} satisfies RuntimeBindings;
`;

export const installationSource = String.raw`import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile, lstat } from 'node:fs/promises';
import { ensure } from './modules/index.ts';


const directory = new URL('../../.srijika/', import.meta.url);
const file = new URL('owner-setup.txt',directory);
export function same(a:string,b:string){
  const left=Buffer.from(a), right=Buffer.from(b);
  return left.length===right.length && timingSafeEqual(left,right);
}
export async function installation(proof?:string) {
  ensure(process.env.SRIJIKA_ADMIN_ENABLED!=='false',404);
  await mkdir(directory,{recursive:true,mode:0o700});
  ensure((await lstat(directory)).isDirectory(),403);
  if(proof===undefined) {
    try {
      await writeFile(file,randomBytes(24).toString('hex')+'\n',{mode:0o600,flag:'wx'});
    } catch (error) {
      if(!(error instanceof Error && 'code' in error && error.code==='EEXIST'))throw error;
    }
    return;
  }
  const stat=await lstat(file).catch(()=>null);
  ensure(stat?.isFile() && stat.size===49,403,'Check the installation code.');
  ensure(same(proof.trim(),(await readFile(file,'utf8')).trim()),403,'Check the installation code.');
}
export const clear=()=>unlink(file).catch(()=>undefined);

`;
export const accessSource = String.raw`import type { DB } from './modules/index.ts';
import { same } from './installation.ts';
export { installation, clear } from './installation.ts';
import { identity } from './modules/index.ts';
import { matrix } from './modules/index.ts';
class Principal {
  constructor(owner:boolean, codes:string[], id:string) {
    this.owner=owner; this.grants=new Set(codes); this.id=id;
  }
  readonly owner:boolean; readonly grants:Set<string>; readonly id:string;
}
export async function sessionActor(request:Request,db:DB){
  const user=await identity(request,db);
  if(!user)return null;
  const grants=user.owner ? [] : (await matrix(db,user.id))
    .filter(g=>g.department==='global').map(g=>g.permission);
  return new Principal(user.owner,grants,user.id);
}
export function serviceActor(request:Request) {
  const token=process.env.ORDERS_READ_TOKEN;
  if(token && same(request.headers.get('authorization')??'','Bearer '+token))
    return new Principal(false,['GET /api/orders'],'storefront');
  return null;
}
export function permitted(actor:unknown, code:string){
  return actor instanceof Principal && (actor.owner || (code!=='owner' && actor.grants.has(code)));
}
`;
