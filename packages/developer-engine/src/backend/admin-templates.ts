import { adminTeam } from './admin-team.js';
import { adminLogin } from './admin-login.js';
import { adminRecords } from './admin-records.js';
import { adminDirectory } from './admin-directory.js';
import { adminStyles } from './admin-styles.js';
import { graphPage } from './graph-page.js';
export const adminTemplates: Readonly<Record<string, string>> = {
  ...adminStyles,
  ...adminTeam,
  ...adminLogin,
  ...adminDirectory,
  ...adminRecords,
  'app/graph-view/page.jsx': graphPage,
  'lib/session.js': String.raw`import { cookies, headers } from 'next/headers';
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
export async function moduleRequest(path, body, credential) {
  const {baseUrl}=await environment();
  if(!builtin || !/^(auth|roles|audit)\/[a-z-]+$/.test(path)) notFound();
  const token=credential ?? (await cookies()).get('srijika-admin-user')?.value;
  return fetch(new URL('/api/_modules/'+path,baseUrl),{
    method:body?'POST':'GET',
    headers:{'content-type':'application/json',...(token && {cookie:'sj_session='+token})},
    body:body?JSON.stringify(body):undefined,cache:'no-store',redirect:'error'
  });
}
export async function moduleData(path) {
  const response=await moduleRequest(path);
  return response.ok ? (await response.json()).data : null;
}
export async function session(credential) {
  const { baseUrl, h } = await environment();
  const auth =
    builtin ? (credential ?? (await cookies()).get('srijika-admin-user')?.value) : credential ?? h.get('authorization') ?? (await cookies()).get('srijika-admin-session')?.value;
  const requestHeaders = auth ? builtin ? {cookie:"sj_session="+auth} : { authorization: auth } : {};
  const client = createClient({
    baseUrl,
    headers: requestHeaders,
    fetch: (url, opts) => fetch(url, { ...opts, redirect: 'error', cache: 'no-store' }),
  });
  let canExplore=false, management=false;
  async function capabilities(resource, id) {
    const url = new URL('/api/_admin/capabilities', baseUrl);
    if (resource) url.searchParams.set('resource', resource);
    if (id) url.searchParams.set('id', id);
    const res = await fetch(url, { headers: requestHeaders, cache: 'no-store', redirect: 'error' });
    if (res.status === 404) notFound();
    if (res.status === 403) return null;
    if (!res.ok) throw new Error('Administration service unavailable.');
    const data=await res.json();
    canExplore=data.canExplore;
    management=builtin && data.canManage===true;
    return data.resources;
  }
  async function graph(){
    const res=await fetch(new URL('/api/_admin/graph',baseUrl),{headers:requestHeaders,cache:'no-store',redirect:'error'});
    if(res.status===403 || res.status===404)notFound();
    if(!res.ok)throw new Error('Connections unavailable.');
    return res.json();
  }
  return { client, capabilities, graph,canManage:()=>management,canExploreGraph:()=>canExplore, authenticated: Boolean(auth) };
}
`,
  'lib/record-input.js': String.raw`export function operationArgs(name, id, input) {
  if (name === 'create') return { input };
  if (name === 'delete') return { id };
  return { id, input };
}
export function recordInput(operation, fields, original, form) {
  const input = Object.create(null);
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
  'lib/actions.js': String.raw`'use server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { environment, session, moduleRequest } from './session';
import { builtin } from './mode';
const base=process.env.NEXT_PUBLIC_ADMIN_BASE || '/';
export async function manage(path,body) {
  if(!['auth/create','auth/active','auth/reset','auth/owner','roles/role','roles/department','roles/assign'].includes(path))
    return {ok:false,message:'Unknown action.'};
  const current=await session();
  if(!await current.capabilities() || !current.canManage())return {ok:false,message:'Owner access required.'};
  const res=await moduleRequest(path,body);
  if(res.ok)revalidatePath('/','layout');
  return {ok:res.ok,message:res.ok?'Saved.':(await res.json()).error || 'Check the details.'};
}
export async function account(mode,previous,form){
  if(!['bootstrap','recover','sign-in'].includes(mode))return {message:'Invalid action.'};
  const field=name=>String(form.get(name)??'');
  const password=field('password');
  if(mode!=='sign-in' && field('confirm')!==password)return {message:'Passwords do not match.'};
  const res=await moduleRequest('auth/'+mode,{
    username:field('username').trim(),password,setup:field('setup'),recovery:field('recovery')
  });
  const result=await res.json();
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
export async function login(previous, form) {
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
export async function operate(resource, id, name, original, previous, form) {
  if (![resource, name].every((v) => typeof v === 'string' && /^[a-z][a-z0-9_-]*$/.test(v)))
    return 'Unknown operation.';
  const { client, capabilities } = await session();
  const model = await capabilities(resource, id);
  const spec = model?.[resource]?.operations;
  if (
    !spec ||
    !Object.hasOwn(spec, name) ||
    !Object.hasOwn(client[resource] ?? {}, name) ||
    ['read', 'list'].includes(name)
  )
    return 'Access denied.';
  try {
    let input = {};
    if (name === 'create' || name === 'update') {
      input = recordInput(name, spec[name].fields, original, form);
      if (name === 'update' && !Object.keys(input).length) return 'No changes to save.';
    } else {
      if (form.get('confirm') !== 'yes') return 'Confirm the operation.';
      if (name !== 'delete') input = JSON.parse(String(form.get('input') || '{}'));
    }
    await client[resource][name](operationArgs(name, id, input));
  } catch (e) {
    return e.status === 403
      ? 'Access denied.'
      : e.status === 409
        ? 'Record changed. Refresh and review.'
        : e.status === 404
          ? 'Record no longer available.'
          : 'Check the submitted values and try again.';
  }
  revalidatePath('/', 'layout');
  return 'Saved.';
}
`,
  'lib/list-query.js': String.raw`export function listQuery(params, fields) {
  const result = {};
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
  'app/[[...segments]]/page.jsx': String.raw`import Workspace from '../../components/Workspace';
import Directory from '../../components/Directory';
import { Mark, title } from '../../components/Symbol';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { session, moduleData } from '../../lib/session';
import { builtin } from '../../lib/mode';
import Account from '../../components/Account';
import { login } from '../../lib/actions';
import FeedbackForm from '../../components/FeedbackForm';
import OperationForm from '../../components/OperationForm';
import Records from '../../components/Records';
import Customize from '../../components/Customize';
export const dynamic = 'force-dynamic';
export default async function Admin({ params, searchParams }) {
  const [resource, id, ...rest] = (await params).segments ?? [];
  if (rest.length) notFound();
  const { client, capabilities, authenticated, canManage, canExploreGraph } =
    await session();
  const resources = await capabilities(resource, id);
  if (!resources && builtin) {
    const state=await moduleData('auth/status');
    if (!state) throw new Error('Account setup unavailable. Check the database migration.');
    return <Account setup={state.setup} />;
  }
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
      ? resources[resource].operations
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
  let record;
  if (id)
    try {
      record = (await client[resource].read({ id })).data;
    } catch (e) {
      if (e.status === 404) notFound();
      if (e.status === 403)
        return (
          <main className="auth">
            <Mark /><strong>Srijika Studio</strong>
            <h1>Access denied</h1>
          </main>
        );
      throw e;
    }
  const items = names.map((name, i) => {
    const ops = directory[name].operations;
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
      {!resource ? (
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
  'components/Customize.jsx': String.raw`export default function Customize() {
  return null;
}
`,
  'app/layout.jsx': String.raw`import './admin.css';
import './account.css';
export const metadata = { title: 'Srijika Studio · Administration' };
export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`,
};
