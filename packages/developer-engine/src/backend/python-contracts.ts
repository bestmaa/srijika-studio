import type { BackendIR, IRResource } from './ir-schema.js';
import type { BackendField, FieldType } from './model.js';

type Member = [name: string, annotation: string];
const scalar: Record<FieldType, string> = {
  uuid: 'str',
  text: 'str',
  timestamp: 'str',
  integer: 'int',
  boolean: 'bool',
};

// IDs may contain underscores. Action names cannot, so keep the final separator unique.
export function pythonActionType(id: string, name: string) {
  return 'Action_' + id + '_' + name.replaceAll('-', 'H');
}

// Functional TypedDict syntax preserves wire keys such as "class", "class_" and "filter.note".
function dictionary(name: string, members: Member[]) {
  const fields = members.map(
    ([key, annotation]) => '    ' + JSON.stringify(key) + ': ' + annotation + ',',
  );
  return [name + ' = t.TypedDict(' + JSON.stringify(name) + ', {', ...fields, '})'].join('\n');
}

function entries(fields: Record<string, BackendField>) {
  return Object.keys(fields)
    .sort()
    .map((key): [string, BackendField] => [key, fields[key]!]);
}

function members(
  fields: ReturnType<typeof entries>,
  mode: 'stored' | 'create' | 'update',
): Member[] {
  return fields.map(([name, field]) => {
    const nullable = !field.primary && !field.required;
    const type = scalar[field.type] + (nullable ? ' | None' : '');
    const optional = mode === 'update' || (mode === 'create' && nullable);
    return [name, optional ? 't.NotRequired[' + type + ']' : type];
  });
}

function query(fields: ReturnType<typeof entries>): Member[] {
  const keys: Member[] = [
    ['limit', 't.NotRequired[int]'],
    ['offset', 't.NotRequired[int]'],
  ];
  const sort = fields.flatMap(([key, field]) => (field.sort ? [key, '-' + key] : []));
  if (sort.length) {
    const names = sort.map((value) => JSON.stringify(value));
    keys.push(['sort', 't.NotRequired[t.Literal[' + names.join(', ') + ']]']);
  }
  for (const [key, field] of fields) {
    if (field.filter) keys.push(['filter.' + key, 't.NotRequired[' + scalar[field.type] + ']']);
  }
  return keys;
}

function contracts({ id, fields, operations }: IRResource) {
  const all = entries(fields);
  const visible = all.filter(([, field]) => !field.private);
  const writable = visible.filter(([, field]) => field.writable && !field.primary);
  const types = [
    dictionary('Row_' + id, members(all, 'stored')),
    dictionary('Public_' + id, members(visible, 'stored')),
    dictionary('Result_' + id, [['data', 'Public_' + id]]),
  ];
  if (operations['create']) types.push(dictionary('Create_' + id, members(writable, 'create')));
  if (operations['update']) types.push(dictionary('Update_' + id, members(writable, 'update')));
  if (operations['list']) {
    types.push(dictionary('Query_' + id, query(visible)));
    types.push(
      dictionary('List_' + id, [
        ['data', 'list[Public_' + id + ']'],
        ['page', 'Page'],
      ]),
    );
  }
  for (const name of Object.keys(operations).sort()) {
    const { action, input } = operations[name]!;
    if (!action) continue;
    const alias = pythonActionType(id, name);
    types.push(
      input
        ? dictionary(alias, members(entries(input), 'create'))
        : alias + ': t.TypeAlias = dict[str, object]',
    );
  }
  return types;
}

export function pythonContracts(ir: BackendIR): string {
  const resources = [...ir.resources].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return (
    [
      'import typing as t',
      dictionary('Page', [
        ['limit', 'int'],
        ['offset', 'int'],
        ['hasMore', 'bool'],
      ]),
      dictionary('ErrorBody', [['error', 'str']]),
      ...resources.flatMap(contracts),
    ].join('\n\n') + '\n'
  );
}
