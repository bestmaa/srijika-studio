import { graphPage } from './graph-page.js';
export const adminTemplates: Readonly<Record<string, string>> = {
  'app/graph-view/page.jsx': graphPage,
  'lib/session.js': String.raw`import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { createClient } from '@workspace/api-client';
export async function environment() {
  const h = await headers();
  if (
    process.env.SRIJIKA_ADMIN_ENABLED !== 'true' ||
    !process.env.SRIJIKA_ADMIN_HOST ||
    h.get('host') !== process.env.SRIJIKA_ADMIN_HOST
  )
    notFound();
  return { baseUrl: process.env.API_ORIGIN ?? 'http://127.0.0.1:3000', h };
}
export async function session(credential) {
  const { baseUrl, h } = await environment();
  const auth =
    credential ?? h.get('authorization') ?? (await cookies()).get('srijika-admin-session')?.value;
  const requestHeaders = auth ? { authorization: auth } : {};
  const client = createClient({
    baseUrl,
    headers: requestHeaders,
    fetch: (url, opts) => fetch(url, { ...opts, redirect: 'error', cache: 'no-store' }),
  });
  let canExplore=false;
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
    return data.resources;
  }
  async function graph(){
    const res=await fetch(new URL('/api/_admin/graph',baseUrl),{headers:requestHeaders,cache:'no-store',redirect:'error'});
    if(res.status===403 || res.status===404)notFound();
    if(!res.ok)throw new Error('Connections unavailable.');
    return res.json();
  }
  return { client, capabilities, graph,canExploreGraph:()=>canExplore, authenticated: Boolean(auth) };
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
import { environment, session } from './session';
import { recordInput, operationArgs } from './record-input';
const cookie = 'srijika-admin-session';
export async function login(previous, form) {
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
  (await cookies()).set(cookie, '', { path: process.env.NEXT_PUBLIC_ADMIN_BASE || '/', maxAge: 0 });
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
  'components/FeedbackForm.jsx': String.raw`'use client';
import { useActionState, startTransition } from 'react';
export default function FeedbackForm({ action, children, label }) {
  const [message, submit, pending] = useActionState(action, '');
  function send(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => submit(data));
  }
  return (
    <form action={submit} onSubmit={send}>
      {children}
      <button disabled={pending} type="submit">
        {pending ? 'Saving…' : label}
      </button>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </form>
  );
}
`,
  'components/OperationForm.jsx': String.raw`import FeedbackForm from './FeedbackForm';
import { operate } from '../lib/actions';
export default function OperationForm({ resource, id, name, spec, record = {} }) {
  const fields = Object.entries(spec.fields).filter(([, f]) => f.write);
  const edit = name === 'create' || name === 'update';
  if (name === 'update' && !fields.length) return null;
  return (
    <section>
      <h2>{name}</h2>
      <FeedbackForm
        action={operate.bind(null, resource, id, name, record)}
        label={name === 'update' ? 'Save changes' : name}
      >
        {edit ? (
          fields.map(([key, f]) => (
            <label key={key}>
              {key}
              {f.type === 'boolean' ? (
                <select name={key} defaultValue={String(record[key] ?? '')} required={!f.nullable && (name === 'create' || Object.hasOwn(record, key))}>
                  <option value="">Choose</option>
                  <option>true</option>
                  <option>false</option>
                </select>
              ) : (
                <input
                  name={key}
                  type={f.type === 'integer' ? 'number' : 'text'}
                  required={!f.nullable && (name === 'create' || Object.hasOwn(record, key))}
                  defaultValue={record[key] ?? ''}
                />
              )}
            </label>
          ))
        ) : (
          <>
            {name !== 'delete' && (
              <label>
                Action input (JSON)
                <textarea name="input" defaultValue="{}" />
              </label>
            )}
            <label>
              <input type="checkbox" name="confirm" value="yes" required /> Confirm {name} for {id}
            </label>
          </>
        )}
      </FeedbackForm>
    </section>
  );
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
  'components/Records.jsx': String.raw`import Link from 'next/link';
import { listQuery } from '../lib/list-query';
export default async function Records({ resource, spec, client, query }) {
  const path = '/' + resource;
  const permitted = new URLSearchParams();
  for (const [k, v] of Object.entries(query))
    if (typeof v === 'string' && v !== '') permitted.set(k, v);
  const response = await client[resource].list({ query: listQuery(permitted, spec.list.fields) });
  const fields = Object.entries(spec.list.fields).filter(([, f]) => f.read);
  const pageLink = (offset) => {
    const p = new URLSearchParams(permitted);
    p.set('offset', String(offset));
    return path + '?' + p;
  };
  return (
    <section>
      <h2>Records</h2>
      <form method="get">
        {fields
          .filter(([, f]) => f.filter)
          .map(([k]) => (
            <label key={k}>
              Filter by {k}
              <input name={'filter.' + k} defaultValue={query['filter.' + k] ?? ''} />
            </label>
          ))}
        {fields.some(([, f]) => f.sort) && (
          <label>
            Sort by
            <select name="sort" defaultValue={query.sort ?? ''}>
              <option value="">Default</option>
              {fields
                .filter(([, f]) => f.sort)
                .flatMap(([k]) => [
                  <option key={k} value={k}>
                    {k} ascending
                  </option>,
                  <option key={'-' + k} value={'-' + k}>
                    {k} descending
                  </option>,
                ])}
            </select>
          </label>
        )}
        <button type="submit">Apply</button>
      </form>
      {!response.data.length ? (
        <p>No records found.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {fields.map(([k]) => (
                  <th key={k} scope="col">
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {response.data.map((row, i) => (
                <tr key={row.id ?? i}>
                  {fields.map(([k]) => (
                    <td key={k}>
                      {k === 'id' && row.id && spec.read ? (
                        <Link href={path + '/' + row.id}>{row.id}</Link>
                      ) : (
                        String(row[k] ?? '')
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav aria-label="Pages">
        {response.page.offset > 0 && (
          <Link href={pageLink(Math.max(0, response.page.offset - response.page.limit))}>
            Previous
          </Link>
        )}{' '}
        {response.page.hasMore && (
          <Link href={pageLink(response.page.offset + response.page.limit)}>Next</Link>
        )}
      </nav>
    </section>
  );
}
`,
  'app/[[...segments]]/page.jsx': String.raw`import Link from 'next/link';
import { notFound } from 'next/navigation';
import { session } from '../../lib/session';
import { login, logout } from '../../lib/actions';
import FeedbackForm from '../../components/FeedbackForm';
import OperationForm from '../../components/OperationForm';
import Records from '../../components/Records';
import Customize from '../../components/Customize';
export const dynamic = 'force-dynamic';
export default async function Admin({ params, searchParams }) {
  const [resource, id, ...rest] = (await params).segments ?? [];
  if (rest.length) notFound();
  const { client, capabilities, authenticated,canExploreGraph } = await session();
  const resources = await capabilities(resource, id);
  if (!resources)
    return (
      <main>
        <h1>{authenticated ? 'Access denied' : 'Administration sign-in'}</h1>
        <FeedbackForm action={login} label="Sign in">
          <label>
            Access token
            <input type="password" name="credential" required autoComplete="off" />
          </label>
        </FeedbackForm>
      </main>
    );
  const spec =
    resource && Object.hasOwn(resources, resource) ? resources[resource].operations : null;
  if (resource && !spec)
    return (
      <main>
        <h1>Access denied</h1>
      </main>
    );
  if (id && !spec?.read)
    return (
      <main>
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
          <main>
            <h1>Access denied</h1>
          </main>
        );
      throw e;
    }
  return (
    <main>
      <header>
        <Link href="/">Administration</Link>
        {canExploreGraph()&&<Link href="/graph-view">Connections</Link>}
        <form action={logout}>
          <button>Sign out</button>
        </form>
      </header>
      <h1>{resource ?? 'Resources'}</h1>
      {!resource && (
        <nav aria-label="Resources">
          {Object.keys(resources).map((r) => (
            <Link key={r} href={'/' + r}>
              {r}
            </Link>
          ))}
        </nav>
      )}
      {resource && <Customize resource={resource} record={record} />}
      {resource && !id && spec.list && (
        <Records resource={resource} spec={spec} client={client} query={await searchParams} />
      )}
      {record && (
        <section>
          <h2>Record details</h2>
          <dl>
            {Object.entries(record).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{String(v ?? '')}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {resource &&
        Object.entries(spec)
          .filter(([op]) => (id ? !['list', 'read', 'create'].includes(op) : op === 'create'))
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
    </main>
  );
}
`,
  'components/Customize.jsx': String.raw`export default function Customize() {
  return null;
}
`,
  'app/layout.jsx': String.raw`import './admin.css';
export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`,
  'app/admin.css': String.raw`:root {
  color-scheme: light;
  font:
    100%/1.5 system-ui,
    sans-serif;
  background: #f4f6f9;
  color: #162637;
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
}
main {
  max-width: 65rem;
  margin: auto;
  padding: clamp(1rem, 3vw, 3rem);
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid #b8c4d2;
  padding-bottom: 1rem;
}
h1,
h2 {
  line-height: 1.15;
}
section {
  background: white;
  border: 1px solid #ccd5de;
  border-radius: 0.5rem;
  margin: 1rem 0;
  padding: 1rem;
}
label,
dt {
  display: block;
  font-weight: 600;
}
input:not([type='checkbox']),
select,
textarea {
  display: block;
  max-width: 100%;
  width: 25rem;
  margin: 0.3rem 0 0.8rem;
  padding: 0.55rem;
}
button {
  cursor: pointer;
  background: #174677;
  color: white;
  border: 0;
  border-radius: 0.25rem;
  padding: 0.55rem 0.85rem;
  font: inherit;
}
a {
  color: #134775;
  overflow-wrap: anywhere;
}
nav a {
  display: inline-block;
  padding: 0.4rem 0.6rem;
}
.table-wrap {
  overflow: auto;
}
table {
  border-collapse: collapse;
  width: 100%;
}
td,
th {
  text-align: left;
  padding: 0.55rem;
  border-bottom: 1px solid #d1dbe4;
}
dd {
  margin: 0 0 0.5rem;
  overflow-wrap: anywhere;
}
:focus-visible {
  outline: 3px solid #8e4200;
  outline-offset: 3px;
}
`,
};
