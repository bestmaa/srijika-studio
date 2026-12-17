import type { BindingPlan } from './binding-plan.js';
import type { BackendGenerator } from './generation-model.js';
import type { BackendIR } from './ir.js';
import { rustManifest, rustLock } from './rust-cargo.js';
import { rustDispatch } from './rust-dispatch.js';
import { rustLib, rustHost, rustStore } from './rust-host.js';
import { rustModels } from './rust-models.js';
import { rustQuery } from './rust-query.js';

const quote = (value: string) => JSON.stringify(value);

function routes(ir: BackendIR) {
  const fields: string[] = [];
  const table: string[] = [];
  for (const { id, fields: columns, operations } of ir.resources) {
    const name = 'FIELDS_' + id.toUpperCase();
    fields.push('const ' + name + ': &[Field] = &[');
    for (const [key, f] of Object.entries(columns)) {
      if (f.references || (f.unique && !f.primary))
        throw new Error('In-memory storage cannot enforce constraints on ' + id + '.' + key + '.');
      if (operations['create'] && f.required && !f.writable && !f.primary)
        throw new Error('Missing default for required field ' + id + '.' + key + '.');
      fields.push(
        '    Field { name: ' +
          quote(key) +
          ', kind: ' +
          quote(f.type) +
          ', private: ' +
          (f.private === true) +
          ', sort: ' +
          (f.sort === true) +
          ', filter: ' +
          (f.filter === true) +
          ' },',
      );
    }
    fields.push('];');
    for (const [operation, op] of Object.entries(operations)) {
      table.push(
        '    Route { method: ' +
          quote(op.method) +
          ', path: ' +
          quote(op.path) +
          ', resource: ' +
          quote(id) +
          ', operation: ' +
          quote(operation) +
          ', success: ' +
          op.success +
          ', policy: ' +
          quote(op.policy) +
          ', fields: ' +
          name +
          ' },',
      );
    }
  }
  if (!table.length) throw new Error('Enable at least one Rust service operation.');
  return [...fields, 'pub const ROUTES: &[Route] = &[', ...table, '];'].join('\n');
}

function composition(ir: BackendIR, bindings: BindingPlan) {
  const { files, binding } = rustBindings(bindings);
  const auth = binding('providers', 'authenticate');
  const policies = ir.requirements.policies.map(
    (key) => '        ' + quote(key) + ' => ' + binding('policies', key) + '(call),',
  );
  const actions: string[] = [];
  for (const resource of ir.resources) {
    for (const [key, op] of Object.entries(resource.operations)) {
      if (!op.action) continue;
      const module = 'models::r_' + resource.id;
      const input = op.input ? module + '::Action_' + key.replaceAll('-', '_') : 'Value';
      const callback = binding('actions', op.action);
      actions.push(
        '        (' + quote(resource.id) + ', ' + quote(key) + ') => {',
        '            let run: fn(&Call, ' +
          module +
          '::Row, ' +
          input +
          ') -> Result<' +
          module +
          '::Row, Failure> = ' +
          callback +
          ';',
        '            let row = serde_json::from_value(row).map_err(|_| Failure::internal())?;',
        '            let input = serde_json::from_value(call.input.clone()).map_err(|_| Failure::invalid())?;',
        '            serde_json::to_value(run(call, row, input)?).map_err(|_| Failure::internal())',
        '        },',
      );
    }
  }
  return [
    rustLib,
    ...Array.from(
      files,
      ([file, name]) => '#[path = "../../../../../' + file + '"]\nmod ' + name + ';',
    ),
    '',
    routes(ir),
    '',
    'fn authenticate(request: &Request) -> Option<String> {',
    '    ' + auth + '(request)',
    '}',
    'fn allowed(policy: &str, call: &Call) -> bool {',
    '    match policy {',
    ...policies,
    '        _ => false,',
    '    }',
    '}',
    'fn action(call: &Call, ' +
      (actions.length ? 'row' : '_row') +
      ': Value) -> Result<Value, Failure> {',
    '    match (call.resource, call.operation) {',
    ...actions,
    '        _ => Err(Failure::internal()),',
    '    }',
    '}',
    '',
  ].join('\n');
}

export const rustGenerator: BackendGenerator = {
  id: 'rust',
  target: 'rust',
  version: 1,
  capabilities: ['policies', 'actions', 'transactions', 'record-locks'],
  render(ir, bindings) {
    const library = composition(ir, bindings);
    const sources = ir.resources.map((r) => r.id);
    const declarations = ir.resources.flatMap((r) =>
      Object.keys(r.fields).map((key) => r.id + '/field/' + key),
    );
    const operations = ir.resources.flatMap((r) =>
      Object.keys(r.operations).map((key) => r.id + '/operation/' + key),
    );
    return [
      { path: 'Cargo.toml', content: rustManifest, sources },
      { path: 'Cargo.lock', content: rustLock, sources },
      { path: 'src/lib.rs', content: library, sources: [...sources, ...operations] },
      { path: 'src/main.rs', content: rustHost, sources },
      { path: 'src/models.rs', content: rustModels(ir), sources: [...declarations, ...operations] },
      { path: 'src/dispatch.rs', content: rustDispatch, sources: operations },
      { path: 'src/store.rs', content: rustStore, sources },
      { path: 'src/query.rs', content: rustQuery, sources: declarations },
    ];
  },
};

export function rustBindings(bindings: BindingPlan, allowAliases = false) {
  const registration = bindings.registration;
  if (bindings.target !== 'rust' || !registration) throw new Error('Supply named Rust bindings.');
  if (allowAliases && bindings.routes.some((route) => route.access !== 'managed'))
    throw new Error('Rust PostgreSQL supports managed routes only.');
  if (
    !allowAliases &&
    bindings.routes.some((route) => route.access !== 'managed' || !route.canonical)
  )
    throw new Error('The Rust example supports canonical managed routes only.');
  const files = new Map<string, string>();
  function binding(group: keyof NonNullable<BindingPlan['registration']>, key: string) {
    const entry = registration?.[group][key];
    if (!entry) throw new Error('Missing Rust binding: ' + group + '.' + key + '.');
    const { file, symbol } = entry;
    if (
      !/^src\/(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.rs$/u.test(file) ||
      !/^[a-zA-Z_][a-zA-Z0-9_]*$/u.test(symbol)
    )
      throw new Error('Invalid Rust binding for ' + key + '.');
    const name = files.get(file) ?? 'binding_' + files.size;
    files.set(file, name);
    return name + '::' + symbol;
  }
  return { files, binding };
}
