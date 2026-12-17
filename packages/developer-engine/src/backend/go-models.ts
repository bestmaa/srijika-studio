import type { BackendIR } from './ir.js';
import type { BackendField } from './model.js';

type Mode = 'row' | 'create' | 'update' | 'action';
const scalar = {
  text: 'string',
  integer: 'int32',
  boolean: 'bool',
  uuid: 'string',
  timestamp: 'string',
};

// Resource IDs may contain underscores. An uppercase escape keeps the last underscore
// unambiguous even for actions such as send-email on resources with compound names.
export function actionType(id: string, name: string) {
  return 'Action_' + id + '_' + name.replaceAll('-', 'H');
}

function record(name: string, fields: [string, BackendField][], mode: Mode) {
  const body = ['type ' + name + ' struct {'];
  const encode: string[] = [];
  const members: [string, string, string][] = [];
  let custom = false;
  for (const [key, field] of fields) {
    const member = 'F_' + key;
    const native = scalar[field.type];
    const optional = !field.primary && !field.required;
    const input = mode === 'update' || (mode !== 'row' && optional);
    const type = input ? 'Input[' + native + ']' : (optional ? '*' : '') + native;
    members.push([member, type, '\x60json:"' + key + '"\x60']);
    const put = 'values[' + JSON.stringify(key) + '] = v.' + member;
    if (input) {
      custom = true;
      encode.push('\tif v.' + member + '.Present {', '\t\t' + put + '.Value', '\t}');
    } else encode.push('\t' + put);
  }
  const width = Math.max(0, ...members.map(([key]) => key.length));
  const size = Math.max(0, ...members.map(([, type]) => type.length));
  for (const [key, type, tag] of members)
    body.push('\t' + key.padEnd(width) + ' ' + type.padEnd(size) + ' ' + tag);
  body.push('}');
  if (custom)
    body.push(
      '',
      'func (v ' + name + ') MarshalJSON() ([]byte, error) {',
      '\tvalues := make(map[string]any)',
      ...encode,
      '\treturn json.Marshal(values)',
      '}',
    );
  return body.join('\n');
}

export function goModels(ir: BackendIR) {
  const types: string[] = [];
  for (const { id, fields, operations } of ir.resources) {
    const columns = Object.entries(fields);
    const writable = columns.filter(([, f]) => f.writable && !f.primary && !f.private);
    types.push(
      record('Row_' + id, columns, 'row'),
      record('Create_' + id, writable, 'create'),
      record('Update_' + id, writable, 'update'),
    );
    for (const [key, op] of Object.entries(operations))
      if (op.input) types.push(record(actionType(id, key), Object.entries(op.input), 'action'));
  }
  const imports = types.some((type) => type.includes('json.Marshal('))
    ? ['import "encoding/json"']
    : [];
  return ['package model', ...imports, ...types].join('\n\n') + '\n';
}
