import type { BackendIR } from './ir.js';
import type { BackendField } from './model.js';
import { rustValues } from './rust-values.js';

type Field = Pick<BackendField, 'type' | 'primary' | 'required'>;
type Mode = 'row' | 'create' | 'update' | 'action';
const scalar = {
  text: 'String',
  integer: 'i32',
  boolean: 'bool',
  uuid: 'String',
  timestamp: 'String',
};

function property(key: string, field: Field, mode: Mode, helpers: Set<string>) {
  const required = field.primary || field.required;
  const optional = mode === 'update' || (mode !== 'row' && !required);
  const nullable = mode === 'row' && !required;
  const native = scalar[field.type];
  const type = optional ? `super::Input<${native}>` : nullable ? `Option<${native}>` : native;
  const attrs = ['rename = ' + JSON.stringify(key)];
  if (optional) attrs.push('default', 'skip_serializing_if = "super::Input::is_missing"');
  const nonNull = optional && required;
  let decoder;
  if (field.type === 'uuid' || field.type === 'timestamp') {
    const prefix = nullable ? 'nullable_' : nonNull ? 'non_null_' : optional ? 'optional_' : '';
    decoder = prefix + field.type;
  } else if (nullable) decoder = 'present';
  else if (nonNull) decoder = 'non_null';
  if (decoder) {
    helpers.add(decoder);
    attrs.push(`deserialize_with = "super::${decoder}"`);
  }
  const options = attrs.length === 1 ? attrs[0] : `\n        ${attrs.join(',\n        ')}\n    `;
  return `    #[serde(${options})]
    pub f_${key}: ${type},`;
}

function record(name: string, fields: [string, Field][], mode: Mode, helpers: Set<string>) {
  const body = fields.map(([key, field]) => property(key, field, mode, helpers)).join('\n');
  return [
    ...(mode === 'action' ? ['#[allow(non_camel_case_types)]'] : []),
    '#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]',
    '#[serde(deny_unknown_fields)]',
    `pub struct ${name} {` + (body ? '\n' + body + '\n' : '') + '}',
  ]
    .join('\n')
    .split('\n')
    .map((line) => '    ' + line)
    .join('\n');
}

const decode = `fn decode<T: serde::de::DeserializeOwned + Serialize>(
    value: Value,
    failure: fn() -> crate::Failure,
) -> Result<Value, crate::Failure> {
    let typed = serde_json::from_value::<T>(value).map_err(|_| failure())?;
    serde_json::to_value(typed).map_err(|_| crate::Failure::internal())
}`;

export function rustModels(ir: BackendIR, mode: 'service' | 'types' = 'service'): string {
  const helpers = new Set<string>();
  const modules: string[] = [],
    rows: string[] = [],
    writes: string[] = [];
  for (const { id, fields, operations } of ir.resources) {
    const module = 'r_' + id;
    const columns = Object.entries(fields);
    const writable = columns.filter(
      ([, field]) => field.writable && !field.private && !field.primary,
    );
    const structures = [
      record('Row', columns, 'row', helpers),
      record('CreateInput', writable, 'create', helpers),
      record('UpdateInput', writable, 'update', helpers),
    ];
    rows.push(`        "${id}" => decode::<${module}::Row>(row, crate::Failure::internal),`);
    for (const [name, op] of Object.entries(operations)) {
      if (op.method !== 'POST' && op.method !== 'PATCH') continue;
      let type;
      if (name === 'create') type = 'CreateInput';
      else if (name === 'update') type = 'UpdateInput';
      else if (op.input) {
        type = 'Action_' + name.replaceAll('-', '_');
        structures.push(record(type, Object.entries(op.input), 'action', helpers));
      }
      const call = type
        ? `decode::<${module}::${type}>(input, crate::Failure::invalid)`
        : 'Ok(input)';
      writes.push(`        ("${id}", "${name}") => ${call},`);
    }
    modules.push(`pub mod ${module} {
${structures.join('\n\n')}
}`);
  }
  if (mode === 'types') return [rustValues(helpers, mode), ...modules].join('\n\n') + '\n';
  writes.push('        _ => Err(crate::Failure::invalid()),');
  rows.push('        _ => Err(crate::Failure::internal()),');
  return [
    rustValues(helpers),
    ...modules,
    ...(modules.length ? [decode] : []),
    `pub fn validate(
    resource: &str,
    operation: &str,
    input: Value,
) -> Result<Value, crate::Failure> {
    let fields = input.as_object().ok_or_else(crate::Failure::invalid)?;
    if operation == "update" && fields.is_empty() {
        return Err(crate::Failure::invalid());
    }
    match (resource, operation) {
${writes.join('\n')}
    }
}`,
    `pub fn row(resource: &str, row: Value) -> Result<Value, crate::Failure> {
    if !row.is_object() {
        return Err(crate::Failure::internal());
    }
    match resource {
${rows.join('\n')}
    }
}\n`,
  ].join('\n\n');
}
