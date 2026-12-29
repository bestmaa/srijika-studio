import { srijikaMarkUri } from '../brand.js';
import { adminContracts } from './admin-contracts.js';
import { adminTeam } from './admin-team.js';
import { adminLogin } from './admin-login.js';
import { adminRecords } from './admin-records.js';
import { adminDirectory } from './admin-directory.js';
import { adminStyles } from './admin-styles.js';
import { graphPage } from './graph-page.js';
export const adminTemplates: Readonly<Record<string, string>> = {
  ...adminStyles,
  ...adminContracts,
  ...adminTeam,
  ...adminLogin,
  ...adminDirectory,
  ...adminRecords,
  'app/graph-view/page.tsx': graphPage,
  'lib/session.ts': String.raw`import type { ModuleResponses } from './team';
import type { Capabilities, Graph } from './contracts';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { builtin } from './mode';
import { createClient } from '@workspace/api-client';
export async function environment() {
  const h = await headers();
  const enabled = process.env.SRIJIKA_ADMIN_ENABLED ?? (builtin ? 'true':'false');
  const host=h.get('host') || '';
  const allowed=process.env.SRIJIKA_ADMIN_HOST;
  if (enabled!=='true' || (allowed ? host!==allowed :
      !builtin || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))) notFound();
  return { baseUrl: process.env.API_ORIGIN ?? 'http://127.0.0.1:3000', h };
}
export async function moduleRequest(path: string, body?: object, credential?: string) {
  const {baseUrl}=await environment();
  if(!builtin || !/^(auth|roles|audit)\/[a-z-]+$/.test(path)) notFound();
  const token=credential ?? (await cookies()).get('srijika-admin-user')?.value;
  return fetch(new URL('/api/_modules/'+path,baseUrl),{
    method:body?'POST':'GET',
    headers:{'content-type':'application/json',...(token && {cookie:'sj_session='+token})},
    ...(body && { body: JSON.stringify(body) }),cache:'no-store',redirect:'error'
  });
}
export async function moduleData<K extends keyof ModuleResponses>(path: K): Promise<ModuleResponses[K] | null> {
  const response=await moduleRequest(path);
  if (!response.ok) return null;
  const payload: { data: ModuleResponses[K] } = await response.json();
  return payload.data;
}
export async function session(credential?: string) {
  const { baseUrl, h } = await environment();
  const auth =
    builtin ? (credential ?? (await cookies()).get('srijika-admin-user')?.value) : credential ?? h.get('authorization') ?? (await cookies()).get('srijika-admin-session')?.value;
  const requestHeaders: HeadersInit = auth ? builtin ? {cookie:"sj_session="+auth} : { authorization: auth } : {};
  const client = createClient({
    baseUrl,
    headers: requestHeaders,
    fetch: (url, opts) => fetch(url, { ...opts, redirect: 'error', cache: 'no-store' }),
  });
  let canExplore=false, management=false;
  async function capabilities(resource?: string, id?: string) {
    const url = new URL('/api/_admin/capabilities', baseUrl);
    if (resource) url.searchParams.set('resource', resource);
    if (id) url.searchParams.set('id', id);
    const res = await fetch(url, { headers: requestHeaders, cache: 'no-store', redirect: 'error' });
    if (res.status === 404) notFound();
    if (res.status === 403) return null;
    if (!res.ok) throw new Error('Administration service unavailable.');
    const data: Capabilities = await res.json();
    canExplore=data.canExplore;
    management=builtin && data.canManage===true;
    return data.resources;
  }
  async function graph(): Promise<Graph> {
    const res=await fetch(new URL('/api/_admin/graph',baseUrl),{headers:requestHeaders,cache:'no-store',redirect:'error'});
    if(res.status===403 || res.status===404)notFound();
    if(!res.ok)throw new Error('Connections unavailable.');
    return res.json();
  }
  return { client, capabilities, graph,canManage:()=>management,canExploreGraph:()=>canExplore, authenticated: Boolean(auth) };
}
`,
  'lib/admin-entry.ts': String.raw`export async function openAdmin<T>(
  builtin: boolean,
  authenticated: boolean,
  capabilities: () => Promise<T | null>,
  status: () => Promise<{ setup: boolean } | null>,
) {
  // An independently disabled API still needs to reject this page before a form can render.
  const [resources, initial] = await Promise.all([
    capabilities(),
    builtin && !authenticated ? status() : undefined,
  ]);
  if (resources || !builtin) return { resources, account: null };
  const account = authenticated ? await status() : initial;
  if (typeof account?.setup !== 'boolean') throw new Error('Account setup unavailable. Check the database migration.');
  return { resources, account };
}
`,
  'lib/record-input.ts': String.raw`import type { Cell, Fields, Row } from './contracts';
export function operationArgs(name: string, id: string | undefined, input: unknown) {
  if (name === 'create') return { input };
  if (name === 'delete') return { id };
  return { id, input };
}
export function recordInput(operation: 'create' | 'update', fields: Fields, original: Row, form: FormData) {
  const input: Record<string, Cell> = Object.create(null);
  for (const [key, field] of Object.entries(fields)) {
    if (!field.write || !form.has(key)) continue;
    const raw = String(form.get(key));
    const initial = Object.hasOwn(original, key) ? original[key] : null;
    if (operation === 'update' && raw === String(initial ?? '')) continue;
    if (raw === '') {
      if (operation === 'update' && field.nullable) input[key] = null;
      continue;
    }
    input[key] = field.type === 'integer' ? Number(raw) : field.type === 'boolean' ? raw === 'true' : raw;
  }
  return input;
}
`,
  'lib/actions.ts': String.raw`'use server';
import { ApiError } from '@workspace/api-client';
import type { FormResult, AccountResult, AccountMode } from './team';
import type { Row } from './contracts';
import { resourceClient } from './resource';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { environment, session, moduleRequest } from './session';
import { builtin } from './mode';
const base=process.env.NEXT_PUBLIC_ADMIN_BASE || '/';
export async function manage(path: string, body: object): Promise<FormResult> {
  if(!['auth/create','auth/active','auth/reset','auth/owner','roles/role','roles/department','roles/assign'].includes(path))
    return {ok:false,message:'Unknown action.'};
  const current=await session();
  if(!await current.capabilities() || !current.canManage())return {ok:false,message:'Owner access required.'};
  const res=await moduleRequest(path,body);
  if(res.ok)revalidatePath('/','layout');
  if (res.ok) return { ok: true, message: 'Saved.' };
  const failure: { error?: string } = await res.json();
  return { ok: false, message: failure.error || 'Check the details.' };
}
export async function account(mode: AccountMode, previous: AccountResult, form: FormData): Promise<AccountResult>{
  if(!['bootstrap','recover','sign-in'].includes(mode))return {message:'Invalid action.'};
  const field=(name: string)=>String(form.get(name)??'');
  const password=field('password');
  if(mode!=='sign-in' && field('confirm')!==password)return {message:'Passwords do not match.'};
  const res=await moduleRequest('auth/'+mode,{
    username:field('username').trim(),password,setup:field('setup'),recovery:field('recovery')
  });
  const result: { error?: string; data: { recovery: string } } = await res.json();
  if(!res.ok)return {message:result.error || 'Access denied.'};
  if(mode!=='sign-in')return {recovery:result.data.recovery};
  const token=/^sj_session=([0-9a-f]{64});/.exec(res.headers.get('set-cookie')||'')?.[1];
  if(!token || !await (await session(token)).capabilities()) {
    if(token) await moduleRequest('auth/sign-out',{},token);
    return {message:'This account does not have admin access.'};
  }
  (await cookies()).set('srijika-admin-user',token,{
    path:base,httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict',maxAge:28800
  });
  revalidatePath('/','layout');
  return {};
}
import { recordInput, operationArgs } from './record-input';
const cookie = 'srijika-admin-session';
export async function login(previous: string, form: FormData) {
  if(builtin)return 'Use your password.';
  const value = String(form.get('credential') ?? '');
  if (!value || value.length > 4096 || /[\r\n]/.test(value)) return 'Enter a valid access token.';
  const { capabilities } = await session('Bearer ' + value);
  if (!(await capabilities())) return 'Access denied.';
  (await cookies()).set(cookie, 'Bearer ' + value, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: process.env.NEXT_PUBLIC_ADMIN_BASE || '/',
    maxAge: 3600,
  });
  revalidatePath('/', 'layout');
  return 'Signed in.';
}
export async function logout() {
  await environment();
  if(builtin) {
    await moduleRequest('auth/sign-out',{});
    (await cookies()).set('srijika-admin-user','',{path:base,maxAge:0});
  } else (await cookies()).set(cookie, '', { path: process.env.NEXT_PUBLIC_ADMIN_BASE || '/', maxAge: 0 });
  revalidatePath('/', 'layout');
}
export async function operate(resource: string, id: string | undefined, name: string, original: Row, previous: string, form: FormData) {
  if (![resource, name].every((v) => typeof v === 'string' && /^[a-z][a-z0-9_-]*$/.test(v)))
    return 'Unknown operation.';
  const { client, capabilities } = await session();
  const model = await capabilities(resource, id);
  const spec = model?.[resource]?.operations;
  if (
    !spec ||
    !Object.hasOwn(spec, name) ||
    !spec[name] ||
    ['read', 'list'].includes(name)
  )
    return 'Access denied.';
  try {
    let input: unknown = {};
    if (name === 'create' || name === 'update') {
      const edits = recordInput(name, spec[name].fields, original, form);
      input = edits;
      if (name === 'update' && !Object.keys(edits).length) return 'No changes to save.';
    } else {
      if (form.get('confirm') !== 'yes') return 'Confirm the operation.';
      if (name !== 'delete') input = JSON.parse(String(form.get('input') || '{}'));
    }
    await resourceClient(client, resource).call(name, operationArgs(name, id, input));
  } catch (e) {
    const status = e instanceof ApiError ? e.status : undefined;
    return status === 403
      ? 'Access denied.'
      : status === 409
        ? 'Record changed. Refresh and review.'
        : status === 404
          ? 'Record no longer available.'
          : 'Check the submitted values and try again.';
  }
  revalidatePath('/', 'layout');
  return 'Saved.';
}
`,
  'lib/list-query.ts': String.raw`import type { Fields } from './contracts';
export function listQuery(params: URLSearchParams, fields: Fields) {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, raw] of params) {
    if (key === 'limit' || key === 'offset') {
      result[key] = /^\d+$/.test(raw) ? Number(raw) : NaN;
    } else if (key === 'sort') {
      if (fields[raw.replace(/^-/, '')]?.sort) result.sort = raw;
    } else if (key.startsWith('filter.')) {
      const field = fields[key.slice(7)];
      if (!field?.filter) continue;
      if (field.type === 'integer') result[key] = /^-?\d+$/.test(raw) ? Number(raw) : NaN;
      else if (field.type === 'boolean' && ['true','false'].includes(raw)) result[key] = raw === 'true';
      else result[key] = raw;
    }
  }
  return result;
}
`,
  'app/[[...segments]]/page.tsx': String.raw`import { ApiError } from '@workspace/api-client';
import type { Query, Row } from '../../lib/contracts';
import { resourceClient } from '../../lib/resource';
import Workspace from '../../components/Workspace';
import Directory from '../../components/Directory';
import { Mark, title } from '../../components/Symbol';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { session, moduleData } from '../../lib/session';
import { openAdmin } from '../../lib/admin-entry';
import { builtin } from '../../lib/mode';
import Account from '../../components/Account';
import { login } from '../../lib/actions';
import FeedbackForm from '../../components/FeedbackForm';
import OperationForm from '../../components/OperationForm';
import Records from '../../components/Records';
import Customize from '../../components/Customize';
export const dynamic = 'force-dynamic';
export default async function Admin({ params, searchParams }: { params: Promise<{ segments?: string[] }>; searchParams: Promise<Query> }) {
  const [resource, id, ...rest] = (await params).segments ?? [];
  if (rest.length) notFound();
  const { client, capabilities, authenticated, canManage, canExploreGraph } =
    await session();
  const { resources, account } = await openAdmin(
    builtin, authenticated, () => capabilities(resource, id), () => moduleData('auth/status'),
  );
  if (account) return <Account setup={account.setup} />;
  if (!resources)
    return (
      <main className="auth">
        <Mark /><strong>Srijika Studio</strong>
        <h1>{authenticated ? 'Access denied' : 'Administration sign-in'}</h1>
        <FeedbackForm action={login} label="Sign in">
          <label>
            Access token
            <input
              type="password"
              name="credential"
              required
              autoComplete="off"
            />
          </label>
        </FeedbackForm>
      </main>
    );
  const directory = resource ? await capabilities() : resources;
  if (!directory) notFound();
  const names = Object.keys(directory).sort();
  const spec =
    resource && Object.hasOwn(resources, resource)
      ? resources[resource]?.operations
      : null;
  if (resource && !spec)
    return (
      <main className="auth">
        <Mark /><strong>Srijika Studio</strong>
        <h1>Access denied</h1>
      </main>
    );
  if (id && !spec?.read)
    return (
      <main className="auth">
        <Mark /><strong>Srijika Studio</strong>
        <h1>Access denied</h1>
      </main>
    );
  let record: Row | undefined;
  if (id && resource)
    try {
      record = (await resourceClient(client, resource).read(id)).data;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) notFound();
      if (e instanceof ApiError && e.status === 403)
        return (
          <main className="auth">
            <Mark /><strong>Srijika Studio</strong>
            <h1>Access denied</h1>
          </main>
        );
      throw e;
    }
  const items = Object.entries(directory).sort(([a], [b]) => a.localeCompare(b)).map(([name, { operations: ops }], i) => {
    const fields = new Set(
      Object.values(ops).flatMap((op) => Object.keys(op.fields)),
    );
    return {
      name,
      count: fields.size,
      color: i % 6,
      access: Object.keys(ops).some((key) => !['list', 'read'].includes(key))
        ? 'Editable'
        : 'Read only',
    };
  });
  return (
    <Workspace
      names={names}
      resource={resource}
      connections={canExploreGraph()}
      management={canManage()}
    >
      {!resource || !spec ? (
        <Directory items={items} />
      ) : (
        <>
          <Link className="back" href={id ? '/' + resource : '/'}>
            ← {id ? title(resource) : 'All resources'}
          </Link>
          <div className="heading">
            <h1>{title(resource)}</h1>
            {!id && spec.create && spec.list && (
              <a className="primary" href="#create">
                + New record
              </a>
            )}
          </div>
          <Customize resource={resource} record={record} />
          {resource && !id && spec.list && (
            <Records
              resource={resource}
              spec={spec}
              client={client}
              query={await searchParams}
            />
          )}
          {record && (
            <section>
              <h2>Record details</h2>
              <dl>
                {Object.entries(record).map(([k, v]) => (
                  <div key={k}>
                    <dt>{title(k)}</dt>
                    <dd>{String(v ?? '')}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {resource &&
            Object.entries(spec)
              .filter(([op]) =>
                id ? !['list', 'read', 'create'].includes(op) : op === 'create',
              )
              .map(([name, descriptor]) => (
                <OperationForm
                  key={name}
                  resource={resource}
                  id={id}
                  name={name}
                  spec={descriptor}
                  record={record}
                />
              ))}
        </>
      )}
    </Workspace>
  );
}
`,
  'components/Customize.tsx': String.raw`import type { Row } from '../lib/contracts';
export default function Customize(_props: { resource: string; record: Row | undefined }) {
  return null;
}
`,
  'app/layout.tsx': String.raw`import './admin.css';
import './account.css';
export const metadata = {
  title: 'Srijika Studio · Administration',
  icons: { icon: "${srijikaMarkUri}" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`,
};
