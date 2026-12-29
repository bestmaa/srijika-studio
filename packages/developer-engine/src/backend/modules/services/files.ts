/** Each installed service owns its client and event helpers for independent removal. */
export const events = String.raw`import type { Context, Row } from '../types.ts';
import { ensure, text } from '../input.ts';
import { first, table } from '../db.ts';
export function ticket(c: Context, fields: string[]) {
  ensure(Object.keys(c.body).every(key => key === 'ticket' || fields.includes(key)));
  const value = text(c.body, 'ticket', 64);
  ensure(/^[a-zA-Z0-9_-]+$/.test(value));
  return value;
}
export async function record(c: Context, name: string, row: Row & { ticket: string }) {
  const fields = Object.keys(row);
  ensure(fields.every(key => /^[a-z][a-z_]*$/.test(key)));
  const columns = fields.map(key => '"'+key+'"').join(',');
  const values = fields.map((_,i) => '$'+(i+1)).join(',');
  const sql = 'INSERT INTO '+table(c.db,name)+' ('+columns+',created) VALUES ('+values+',$'+(fields.length+1)+') '
    +'ON CONFLICT (ticket) DO NOTHING RETURNING id';
  const result = await c.db.query<{id:string}>(sql,[...Object.values(row),new Date().toISOString()]);
  if (result.rows[0]) {
    c.target = result.rows[0].id;
    return { id:c.target, repeated:false };
  }
  const prior = await first(c.db,name,'ticket',row.ticket);
  ensure(prior && fields.every(key => prior[key] === row[key]),409,'Ticket conflict.');
  return { id:prior.id as string, repeated:true };
}
`;

export const accounts = String.raw`import type { Context } from '../types.ts';
import { ensure, text } from '../input.ts';
import { table } from '../db.ts';
export async function recipient(c:Context) {
  const locked = c.db.dialect === 'sqlite' ? '' : ' FOR UPDATE';
  const sql = 'SELECT id FROM '+table(c.db,'accounts')+' WHERE username=$1 AND active=1'+locked;
  const found = await c.db.query<{id:string}>(sql,[text(c.body,'username',64)]);
  ensure(found.rows[0],404,'Unknown recipient.');
  return found.rows[0].id;
}
`;

export function localAdapter(service: string) {
  return `import { ensure } from '../input.ts';
export function local() {
  const mode = process.env.SRIJIKA_${service.toUpperCase()} ?? 'local';
  ensure(mode === 'local',503,'Local ${service} disabled.');
}
`;
}

export function client(name: string, types: string, methods: string) {
  return `${types}
export function ${name}(request: typeof fetch = fetch) {
  async function call<T>(action: string, body?: object): Promise<T> {
    const options: RequestInit = body === undefined ? {} : {
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)
    };
    const response = await request('/api/_modules/${name}/'+action, options);
    if (!response.ok) throw new Error('${name} request failed ('+response.status+').');
    const result = await response.json() as {data:T};
    return result.data;
  }
  return {
${methods}
  };
}
`;
}

export const receipt = 'export type Receipt = { id:string; repeated:boolean };';
