import type { BusinessFlow } from './flows.js';

export function screenFiles(flow: BusinessFlow) {
  const {
    owner,
    resource,
    component,
    title,
    record,
    detail,
    detailLabel,
    action,
    actionLabel,
    state,
  } = flow;
  const feature = 'apps/admin/src/features/' + owner + '/';
  const route = 'apps/admin/app/product/' + owner + '/';
  const path = '/product/' + owner;
  return {
    [feature + component + '.ui.tsx']: `import type { ReactNode } from 'react';

export interface ${component}UIProps {
  title: string;
  description: string;
  children?: ReactNode;
}

export function ${component}UI(props: ${component}UIProps) {
  return (
    <main>
      <h1>{props.title}</h1>
      <p>{props.description}</p>
      {props.children}
    </main>
  );
}
`,
    [feature + component + '.connector.tsx']:
      `import { ${component}UI, type ${component}UIProps } from './${component}.ui';

export function ${component}Connector(props: ${component}UIProps) {
  return <${component}UI title={props.title} description={props.description}>{props.children}</${component}UI>;
}
`,
    [route + 'actions.ts']: `'use server';

import { revalidatePath } from 'next/cache';
import { session } from '../../../lib/session';

function value(data: FormData, key: string) {
  const input = data.get(key);
  if (typeof input !== 'string' || !input.trim() || input.length > 160)
    throw new Error('Enter a value of up to 160 characters.');
  return input.trim();
}

export async function addRecord(data: FormData) {
  const { client } = await session();
  await client.${resource}.create({ input: { title: value(data, 'title'), ${detail}: value(data, '${detail}') } });
  revalidatePath('${path}');
}

export async function advanceRecord(data: FormData) {
  const { client } = await session();
  await client.${resource}.${action}({ id: value(data, 'id'), input: {} });
  revalidatePath('${path}');
}
`,
    [route + 'page.tsx']: `import Link from 'next/link';
import { session } from '../../../lib/session';
import { ${component}Connector } from '../../../src/features/${owner}/${component}.connector';
import { addRecord, advanceRecord } from './actions';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const current = await session();
  const operations = (await current.capabilities('${resource}'))?.['${resource}']?.operations;
  const records = operations?.['list'] ? (await current.client.${resource}.list()).data : [];
  return (
    <${component}Connector title="${title}" description="Create a ${record} and follow its status.">
      <Link href="/product">Product examples</Link>
      {!operations?.['list'] && <p>Sign in with permission to view these records. <Link href="/">Open sign-in</Link></p>}
      {operations?.['create'] && (
        <form action={addRecord}>
          <label>Title <input name="title" required maxLength={160} /></label>
          <label>${detailLabel} <input name="${detail}" required maxLength={160} /></label>
          <button type="submit">Add ${record}</button>
        </form>
      )}
      {operations?.['list'] && records.length === 0 && <p>No records yet.</p>}
      <ul>
        {records.map((item) => (
          <li key={item.id}>
            <p>{item.title} · {item.${detail}} · {item.status ?? 'New'}</p>
            {operations?.['${action}'] && item.status !== '${state}' && (
              <form action={advanceRecord}>
                <input type="hidden" name="id" value={item.id} />
                <button type="submit">${actionLabel}</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </${component}Connector>
  );
}
`,
  };
}

export function productIndex(flows: readonly BusinessFlow[]) {
  const links = flows.map(
    ({ owner, title }) => `        <li><Link href="/product/${owner}">${title}</Link></li>`,
  );
  return `import Link from 'next/link';

export default function ProductExamples() {
  return (
    <main>
      <h1>Product examples</h1>
      <ul>
${links.join('\n')}
      </ul>
      <Link href="/">Administration</Link>
    </main>
  );
}
`;
}
