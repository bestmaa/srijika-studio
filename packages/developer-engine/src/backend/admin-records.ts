export const adminRecords = {
  'components/RecordTable.tsx': String.raw`'use client';
import type { Page } from '@workspace/api-client';
import type { Row, Cell } from '../lib/contracts';
import Link from 'next/link';
import { useState } from 'react';
import Symbol, { title } from './Symbol';

function Value({ value }: { value: Cell | undefined }) {
  const [expanded, setExpanded] = useState(false);
  if (typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9-]{27}$/i.test(value)) {
    return (
      <button
        className="identifier"
        aria-expanded={expanded}
        title={value}
        aria-label={(expanded ? 'Collapse ' : 'Show ') + value}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? value : value.slice(0, 8) + '…' + value.slice(-4)}
      </button>
    );
  }
  return String(value ?? '—');
}
export default function RecordTable({
  rows,
  fields,
  path,
  read,
  page,
  previous,
  next,
}: {
  rows: Row[]; fields: string[]; path: string; read: boolean; page: Page<Row>['page'];
  previous: string | null; next: string | null;
}) {
  const [text, setText] = useState('');
  const shown = rows.filter((row) =>
    fields.some((key) =>
      String(row[key] ?? '')
        .toLowerCase()
        .includes(text.trim().toLowerCase()),
    ),
  );
  return (
    <>
      <div className="results">
        <h2>Records</h2>
        <label className="search">
          <Symbol name="search" />
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search this page…"
            aria-label="Search this page"
          />
        </label>
      </div>
      {!shown.length ? (
        <p className="empty">
          {rows.length ? 'No matches on this page.' : 'No records found.'}
        </p>
      ) : (
        <div
          className="table-wrap"
          role="region"
          aria-label="Records"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                {fields.map((key) => (
                  <th key={key} scope="col">
                    {title(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row, i) => (
                <tr key={row.id ?? i}>
                  {fields.map((key) => (
                    <td key={key} data-label={title(key)}>
                      {key === fields[0] &&
                      row.id &&
                      fields.includes('id') &&
                      read ? (
                        <Link href={path + '/' + row.id} prefetch={false}>
                          {String(row[key] || row.id)}
                          <Symbol name="arrow" size={14} />
                        </Link>
                      ) : typeof row[key] === 'boolean' ? (
                        <span className={'badge' + (row[key] ? ' edit' : '')}>
                          {String(row[key])}
                        </span>
                      ) : (
                        <Value value={row[key]} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav className="pager" aria-label="Pages">
        <span role="status">
          {text
            ? shown.length + ' of ' + rows.length + ' on this page'
            : rows.length
              ? 'Rows ' + (page.offset + 1) + '–' + (page.offset + rows.length)
              : '0 rows'}
        </span>
        {previous && <Link href={previous}>Previous</Link>}
        {next && <Link href={next}>Next</Link>}
      </nav>
    </>
  );
}
`,
  'components/Records.tsx': String.raw`import { ApiError, type Client } from '@workspace/api-client';
import type { Operations, Query } from '../lib/contracts';
import { resourceClient } from '../lib/resource';
import RecordTable from './RecordTable';
import Symbol, { title } from './Symbol';
import Link from 'next/link';
import { listQuery } from '../lib/list-query';
export default async function Records({ resource, spec, client, query }: {
  resource: string; spec: Operations; client: Client; query: Query;
}) {
  if (!spec.list) return null;
  const path = '/' + resource;
  const permitted = new URLSearchParams();
  for (const [k, v] of Object.entries(query))
    if (typeof v === 'string' && v !== '') permitted.set(k, v);
  let response;
  try {
    response = await resourceClient(client, resource).list(listQuery(permitted, spec.list.fields));
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 400) && !(error instanceof TypeError)) throw error;
    return (
      <section role="alert">
        Check the filter values. <Link href={path}>Reset filters</Link>
      </section>
    );
  }
  const fields = Object.entries(spec.list.fields).filter(([, f]) => f.read);
  const rank = (key: string) =>
    ['name', 'title', 'label'].includes(key) ? 0 : key === 'id' ? 2 : 3;
  const columns = fields.map(([key]) => key).sort((a, b) => rank(a) - rank(b));
  const pageLink = (offset: number) => {
    const p = new URLSearchParams(permitted);
    p.set('offset', String(offset));
    return path + '?' + p;
  };
  return (
    <section className="records">
      <details
        open={permitted.size > 0}
        key={'filters-' + permitted.toString()}
      >
        <summary>
          <Symbol name="filter" size={16} />
          Filters &amp; sorting
        </summary>
        <form className="filters" method="get">
          {fields
            .filter(([, f]) => f.filter)
            .map(([k]) => (
              <label key={k}>
                Filter by {title(k)}
                <input
                  name={'filter.' + k}
                  defaultValue={query['filter.' + k] ?? ''}
                />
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
                      {title(k)} ascending
                    </option>,
                    <option key={'-' + k} value={'-' + k}>
                      {title(k)} descending
                    </option>,
                  ])}
              </select>
            </label>
          )}
          <label>
            Rows per page
            <select name="limit" defaultValue={query.limit ?? 25}>
              {[10, 25, 50, 100].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <button type="submit">Apply</button>
          <Link href={path}>Reset filters</Link>
        </form>
      </details>
      <RecordTable
        key={permitted.toString()}
        rows={response.data}
        fields={columns}
        path={path}
        read={!!spec.read}
        page={response.page}
        previous={
          response.page.offset > 0
            ? pageLink(Math.max(0, response.page.offset - response.page.limit))
            : null
        }
        next={
          response.page.hasMore
            ? pageLink(response.page.offset + response.page.limit)
            : null
        }
      />
    </section>
  );
}
`,
  'components/OperationForm.tsx': String.raw`import type { Operation, Row } from '../lib/contracts';
import FeedbackForm from './FeedbackForm';
import { operate } from '../lib/actions';
export default function OperationForm({
  resource,
  id,
  name,
  spec,
  record = {},
}: {
  resource: string; id: string | undefined; name: string; spec: Operation; record: Row | undefined;
}) {
  const fields = Object.entries(spec.fields).filter(([, f]) => f.write);
  const edit = name === 'create' || name === 'update';
  if (name === 'update' && !fields.length) return null;
  return (
    <section id={name} className={name === 'delete' ? 'danger' : 'operation'}>
      <h2>
        {name === 'create'
          ? 'New record'
          : name === 'update'
            ? 'Edit record'
            : name}
      </h2>
      <FeedbackForm
        action={operate.bind(null, resource, id, name, record)}
        label={name === 'update' ? 'Save changes' : name}
      >
        {edit ? (
          fields.map(([key, f]) => (
            <label key={key} className="field">
              {key}
              {f.type === 'boolean' ? (
                <select
                  name={key}
                  defaultValue={String(record[key] ?? '')}
                  required={
                    !f.nullable &&
                    (name === 'create' || Object.hasOwn(record, key))
                  }
                >
                  <option value="">Choose</option>
                  <option>true</option>
                  <option>false</option>
                </select>
              ) : (
                <input
                  name={key}
                  type={f.type === 'integer' ? 'number' : 'text'}
                  required={
                    !f.nullable &&
                    (name === 'create' || Object.hasOwn(record, key))
                  }
                  defaultValue={String(record[key] ?? '')}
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
            <label className="confirm">
              <input type="checkbox" name="confirm" value="yes" required />{' '}
              Confirm {name} for {id}
            </label>
          </>
        )}
      </FeedbackForm>
    </section>
  );
}
`,
  'components/FeedbackForm.tsx': String.raw`'use client';
import { useActionState, startTransition } from 'react';
export default function FeedbackForm({ action, children, label }: {
  action: (previous: string, form: FormData) => Promise<string>;
  children: React.ReactNode; label: string;
}) {
  const [message, submit, pending] = useActionState(action, '');
  function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => submit(data));
  }
  return (
    <form className="feedback" action={submit} onSubmit={send}>
      {children}
      <button disabled={pending} type="submit">
        {pending ? 'Saving…' : label}
      </button>
      <p
        className={message === 'Saved.' ? 'success' : 'notice'}
        role="status"
        aria-live="polite"
      >
        {message}
      </p>
    </form>
  );
}
`,
};
