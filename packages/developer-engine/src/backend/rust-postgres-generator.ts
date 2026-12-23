import type { BindingPlan } from './binding-plan.js';
import type { BackendGenerator } from './generation-model.js';
import type { BackendIR } from './ir.js';
import { rustBindings } from './rust-generator.js';
import { gatewayFileFor, permitsGateway, rustGatewayHooks } from './native-gateway.js';
import { rustModels } from './rust-models.js';

function hooks(ir: BackendIR, bindings: BindingPlan) {
  const { files, binding } = rustBindings(bindings, true);
  if (bindings.routes.some((r) => r.access === 'managed' && r.preserveTrailingSlash))
    throw new Error('The Rust PostgreSQL service does not support trailing slash aliases.');
  const aliases = bindings.routes.flatMap((route) =>
    route.access === 'managed' && !route.canonical
      ? [{ operation: route.operation, method: route.method, path: route.path }]
      : [],
  );
  const auth = binding('providers', 'authenticate');
  const policies = ir.requirements.policies.map(
    (name) => '            "' + name + '" => ' + binding('policies', name) + '(call),',
  );
  const actions: string[] = [];
  for (const { id, operations } of ir.resources) {
    for (const [key, op] of Object.entries(operations)) {
      if (!op.action) continue;
      const callback = binding('actions', op.action);
      const model = 'models::r_' + id;
      const input = op.input ? model + '::Action_' + key.replaceAll('-', '_') : 'Value';
      actions.push(
        '            ("' + id + '", "' + key + '") => {',
        '                let row: ' +
          model +
          '::Row = serde_json::from_value(Value::Object(row)).map_err(|_| Error::internal())?;',
        '                let input: ' +
          input +
          ' = serde_json::from_value(call.input.clone()).map_err(|_| Error::invalid())?;',
        '                let changed: ' +
          model +
          '::Row = ' +
          callback +
          '(db, call, row, input' +
          (permitsGateway(ir, op.action)
            ? ', self.0.for_operation("' + id + '.' + key + '")'
            : '') +
          ').await?;',
        '                serde_json::from_value(serde_json::to_value(changed).map_err(|_| Error::internal())?).map_err(|_| Error::internal())',
        '            },',
      );
    }
  }
  return [
    'use serde_json::Value;',
    'use srijika_operations::{Bindings, Call, Error, Request, Result, Scope};',
    'use srijika_storage::{Row, Transaction};',
    'pub mod models;',
    'pub const RESOURCES: &str = include_str!("resources.json");',
    'pub const ALIASES: &str = ' + JSON.stringify(JSON.stringify(aliases)) + ';',
    ...Array.from(
      files,
      ([file, name]) => '#[path = "../../../../' + file + '"]\nmod ' + name + ';',
    ),
    ...(ir.requirements.gateways.length ? rustGatewayHooks : ['pub struct Hooks;']),
    'impl Bindings for Hooks {',
    '    async fn authenticate(&self, request: &Request) -> Result<Value> {',
    '        ' + auth + '(request).await',
    '    }',
    "    fn scope(&self, call: &Call<'_>) -> Result<Scope> {",
    '        match call.route.policy.as_str() {',
    ...policies,
    '            _ => Err(Error::denied()),',
    '        }',
    '    }',
    "    async fn action(&self, db: &mut dyn Transaction, call: &Call<'_>, row: Row) -> Result<Row> {",
    ...(actions.length
      ? [
          '        match (call.resource.id.as_str(), call.operation) {',
          ...actions,
          '            _ => Err(Error::internal()),',
          '        }',
        ]
      : ['        let _ = (db, call, row);', '        Err(Error::internal())']),
    '    }',
    '}',
    '',
  ].join('\n');
}

export const rustPostgresGenerator: BackendGenerator = {
  id: 'rust-postgres',
  target: 'rust',
  version: 1,
  capabilities: ['policies', 'actions', 'transactions', 'record-locks', 'gateways'],
  render(ir, bindings, _source, modes) {
    const resources = ir.resources.map((r) => r.id);
    const declarations = ir.resources.flatMap((r) =>
      Object.keys(r.fields).map((k) => r.id + '/field/' + k),
    );
    const operations = ir.resources.flatMap((r) =>
      Object.keys(r.operations).map((k) => r.id + '/operation/' + k),
    );
    if (!operations.length) throw new Error('Enable at least one Rust service operation.');
    const sources = [...resources, ...declarations, ...operations];
    const contracts = gatewayFileFor(ir, modes);
    return [
      ...contracts,
      { path: 'resources.json', content: JSON.stringify(ir.resources, null, 2) + '\n', sources },
      { path: 'models.rs', content: rustModels(ir, 'types'), sources },
      {
        path: 'mod.rs',
        content: hooks(ir, bindings),
        sources: [...operations, ...contracts.flatMap((c) => c.sources)],
      },
    ];
  },
};
