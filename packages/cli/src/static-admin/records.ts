import { capabilities, request, unavailable, writable, type Field, type Resource } from './api.js';
import { notePreview } from './note-preview.js';
import { el, form, heading, link, lockEditor, search, title, value } from './dom.js';

type RecordData = Record<string, unknown>;
interface Page {
  data: RecordData[];
  page: { hasMore: boolean };
}
function rawValue(initial: unknown) {
  if (typeof initial === 'boolean') return String(initial);
  return value(initial ?? '').replace(/\r\n?/gu, '\n');
}
function input(name: string, spec: Field, initial: unknown) {
  const label = title(name);
  const control =
    spec.type === 'boolean' ? el('select') : spec.type === 'text' ? el('textarea') : el('input');
  if (control instanceof HTMLSelectElement) {
    for (const [key, text] of [
      ['', 'Choose…'],
      ['true', 'Yes'],
      ['false', 'No'],
    ] as const)
      control.add(new Option(text, key));
  } else if (control instanceof HTMLTextAreaElement) {
    control.rows = 3;
  } else {
    if (spec.type === 'integer') {
      control.type = 'number';
      control.step = '1';
    }
    if (spec.type === 'timestamp') control.placeholder = '2026-01-01T00:00:00Z';
    if (spec.type === 'uuid') control.placeholder = 'Record UUID';
  }
  control.name = name;
  control.value = rawValue(initial);
  control.setAttribute('aria-label', label);
  return el('label', 'field', label, control);
}

function changes(fields: Record<string, Field>, row: RecordData, data: FormData, editing: boolean) {
  const result: RecordData = Object.create(null) as RecordData;
  for (const [key, field] of Object.entries(fields)) {
    if (!field.write || !data.has(key)) continue;
    const raw = data.get(key);
    if (typeof raw !== 'string') continue;
    if (editing && raw === rawValue(row[key])) continue;
    if (raw === '') {
      if (editing && field.nullable) result[key] = null;
      else if (editing && field.type === 'text') result[key] = '';
      continue;
    }
    result[key] =
      field.type === 'integer' ? Number(raw) : field.type === 'boolean' ? raw === 'true' : raw;
  }
  if (editing && !Object.keys(result).length) throw new Error('No changes to save.');
  return result;
}

async function edit(
  name: string,
  segment: string,
  url: string,
  route: string,
  replace: (path: string) => void,
) {
  const id = segment === 'new' ? undefined : segment;
  const access = await capabilities(name, id);
  const ops = access.resources[name]?.operations;
  const fields = id ? writable(ops?.['update']?.fields) : ops?.['create']?.fields;
  if (!ops || (!id && !fields) || (id && !ops['read'])) throw unavailable();
  const target = id ? url + '/' + encodeURIComponent(id) : url;
  const row = id ? (await request<{ data: RecordData }>(target)).data : {};
  const content = el('div', 'panel pad stack');
  if (fields) {
    const controls: HTMLElement[] = Object.entries(fields)
      .filter(([, f]) => f.write)
      .map(([key, spec]) => input(key, spec, row[key]));
    const note = row['note'];
    const preview =
      id &&
      name === 'orders' &&
      fields['note']?.write &&
      fields['note'].type === 'text' &&
      ops['read']?.fields['note']?.read &&
      typeof note === 'string'
        ? notePreview(note)
        : undefined;
    if (preview) controls.push(preview.node);
    content.append(
      form(id ? 'Save changes' : 'Create record', controls, async (data) => {
        const body = changes(fields, row, data, !!id);
        const save = () =>
          lockEditor(content, () =>
            request<{ data?: RecordData } | undefined>(target, id ? 'PATCH' : 'POST', body),
          );
        if (preview) {
          if (!(await preview.save(body, save))) return;
        } else await save();
        if (content.isConnected) replace(route);
      }),
    );
  }
  const read = el('dl', 'facts');
  for (const [key, v] of Object.entries(row)) {
    if (fields?.[key]?.write) continue;
    read.append(el('dt', 'muted', title(key)), el('dd', '', value(v)));
  }
  if (read.childElementCount) content.append(read);
  if (id && ops['delete'])
    content.append(
      form(
        'Delete record',
        [],
        async () => {
          if (!window.confirm('Delete this record permanently?')) return;
          await lockEditor(content, () => request(target, 'DELETE'));
          if (content.isConnected) replace(route);
        },
        'danger',
      ),
    );
  return el(
    'section',
    'stack',
    link('← ' + title(name), route, 'back'),
    heading(id ? (fields ? 'Edit record' : 'Record details') : 'New record', title(name)),
    content,
  );
}

function table(rows: RecordData[], resource: Resource, route: string) {
  const ops = resource.operations;
  const fields = Object.entries(ops['list']!.fields)
    .filter(([, f]) => f.read)
    .map(([k]) => k);
  const body = el('tbody');
  const head = el('tr', '', ...fields.map((k) => el('th', '', title(k))), el('th', '', 'Actions'));
  const empty = el('p', 'empty', 'No records on this page.');
  function filter(query: string) {
    body.replaceChildren();
    for (const row of rows) {
      if (!fields.some((k) => value(row[k]).toLowerCase().includes(query))) continue;
      const cells = fields.map((k) => {
        const text = value(row[k]);
        const cell = el(
          'td',
          '',
          el(k === 'id' ? 'code' : 'span', '', k === 'id' ? text.slice(0, 8) + '…' : text),
        );
        cell.title = text;
        return cell;
      });
      const action = el('td');
      if (typeof row['id'] === 'string' && ops['read'])
        action.append(
          link(
            writable(ops['update']?.fields) ? 'Edit' : 'View',
            route + '/' + encodeURIComponent(row['id']),
            'secondary',
          ),
        );
      body.append(el('tr', '', ...cells, action));
    }
    empty.hidden = body.childElementCount > 0;
  }
  filter('');
  return el(
    'div',
    'panel',
    el('div', 'toolbar', el('strong', '', 'Records'), search('Search this page', filter)),
    el('div', 'scroll', el('table', '', el('thead', '', head), body)),
    empty,
  );
}

export async function records(
  name: string,
  resource: Resource,
  params: URLSearchParams,
  replace: (path: string) => void,
  segment?: string,
) {
  const route = '/resources/' + encodeURIComponent(name);
  const url = '/api/' + encodeURIComponent(name);
  if (segment) return edit(name, segment, url, route, replace);
  const ops = resource.operations;
  const page = el(
    'section',
    'stack',
    heading(
      title(name),
      'Manage records in ' + name + '.',
      !!ops['create'] && link('New record', route + '/new', 'primary'),
    ),
  );
  if (!ops['list']) {
    page.append(el('p', 'empty', 'Listing is unavailable with your current permissions.'));
    return page;
  }
  const raw = Number(params.get('offset'));
  const start = Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
  const result = await request<Page>(url + '?limit=25&offset=' + start);
  const controls = el(
    'nav',
    'pager',
    start > 0 && link('Previous', route + '?offset=' + Math.max(0, start - 25), 'secondary'),
    el('span', 'muted', 'Page ' + String(Math.floor(start / 25) + 1)),
    result.page.hasMore && link('Next', route + '?offset=' + (start + 25), 'secondary'),
  );
  page.append(table(result.data, resource, route), controls);
  return page;
}
