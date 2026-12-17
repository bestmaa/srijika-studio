import type { BindingPlan } from './binding-plan.js';
import type { BackendIR } from './ir.js';
import type { BackendField } from './model.js';
import { actionType } from './go-models.js';

const quote = (s: string) => JSON.stringify(s);
type Registration = NonNullable<BindingPlan['registration']>;

export function importsFor(module: string, bindings: BindingPlan, allowAliases = false) {
  const registration = bindings.registration;
  if (bindings.target !== 'go' || !registration) throw new Error('Supply named Go bindings.');
  if (!allowAliases && bindings.routes.some((r) => r.access !== 'managed' || !r.canonical))
    throw new Error('The Go service supports canonical managed routes only.');
  const packages = new Map<string, string>();
  function hook(group: keyof Registration, key: string) {
    const ref = registration?.[group][key];
    if (
      !ref ||
      !/^src\/(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*\.go$/u.test(ref.file) ||
      !/^[A-Z][A-Za-z0-9_]*$/u.test(ref.symbol)
    )
      throw new Error('Expected an exported Go binding for ' + group + '.' + key + '.');
    const path = module + '/' + ref.file.slice(0, ref.file.lastIndexOf('/'));
    const alias = packages.get(path) ?? 'hook' + packages.size;
    packages.set(path, alias);
    return alias + '.' + ref.symbol;
  }
  return { packages, hook };
}

function describe(fields: Record<string, BackendField>) {
  const names = ['primary', 'required', 'private', 'writable', 'filter', 'sort'] as const;
  const width = Math.max(0, ...Object.keys(fields).map((key) => key.length)) + 3;
  const rows = Object.entries(fields).map(([name, f]) => {
    const flags = names.filter((k) => f[k]).map((k) => k[0]!.toUpperCase() + k.slice(1) + ': true');
    return (
      '\t' +
      (quote(name) + ':').padEnd(width) +
      ' {' +
      ['Kind: ' + quote(f.type), ...flags].join(', ') +
      '},'
    );
  });
  return ['map[string]Field{', ...rows, '}'].join('\n');
}

function register(ir: BackendIR) {
  const fields: string[] = [],
    routes: string[] = [];
  for (const { id, fields: columns, operations } of ir.resources) {
    for (const [key, f] of Object.entries(columns)) {
      if (f.references || (f.unique && !f.primary))
        throw new Error('In-memory storage cannot enforce constraints on ' + id + '.' + key + '.');
      if (operations['create'] && f.required && !f.writable && !f.primary)
        throw new Error('Missing default for required field ' + id + '.' + key + '.');
    }
    fields.push('var fields_' + id + ' = ' + describe(columns));
    for (const [key, op] of Object.entries(operations)) {
      routes.push(
        '\t{',
        '\t\tMethod: ' +
          quote(op.method) +
          ', Path: ' +
          quote(op.path) +
          ', Success: ' +
          op.success +
          ',',
        '\t\tResource: ' +
          quote(id) +
          ', Operation: ' +
          quote(key) +
          ', Policy: ' +
          quote(op.policy) +
          ',',
        '\t\tFields: fields_' + id + ', Action: ' + quote(op.action ?? '') + ',',
        ...(op.input ? ['\t\tInput: ' + describe(op.input).replaceAll('\n', '\n\t\t') + ','] : []),
        '\t},',
      );
    }
  }
  if (!routes.length) throw new Error('Enable at least one Go service operation.');
  return [...fields, 'var routes = []Route{', ...routes, '}'];
}

export function goBindings(module: string, ir: BackendIR, bindings: BindingPlan) {
  const { packages, hook } = importsFor(module, bindings);
  const auth = hook('providers', 'authenticate');
  const policies = ir.requirements.policies.flatMap((name) => [
    '\tcase ' + quote(name) + ':',
    '\t\treturn ' + hook('policies', name) + '(ctx, call)',
  ]);
  const checks: string[] = [],
    actions: string[] = [];
  for (const { id, operations } of ir.resources) {
    for (const [name, op] of Object.entries(operations)) {
      if (op.method !== 'POST' && op.method !== 'PATCH') continue;
      const input =
        name === 'create'
          ? 'model.Create_' + id
          : name === 'update'
            ? 'model.Update_' + id
            : op.input
              ? 'model.' + actionType(id, name)
              : 'json.RawMessage';
      checks.push(
        '\tcase ' + quote(id + '.' + name) + ':',
        '\t\treturn json.Unmarshal(input, new(' + input + '))',
      );
      if (!op.action) continue;
      actions.push(
        '\tcase ' + quote(op.action) + ':',
        '\t\treturn invoke[model.Row_' +
          id +
          ', ' +
          input +
          '](ctx, call, row, ' +
          hook('actions', op.action) +
          ')',
      );
    }
  }
  return [
    'package service',
    '',
    'import (',
    '\t"context"',
    '\t"encoding/json"',
    '',
    ...Array.from(
      [...packages, ['srijika.local/service/model', ''] as const].sort(([a], [b]) =>
        a < b ? -1 : 1,
      ),
      ([path, alias]) => '\t' + (alias ? alias + ' ' : '') + quote(path),
    ),
    ')',
    '',
    ...register(ir),
    '',
    'func authenticate(ctx context.Context, req model.Request) (string, error) {',
    '\treturn ' + auth + '(ctx, req)',
    '}',
    '',
    'func allowed(ctx context.Context, policy string, call model.Call) bool {',
    '\tswitch policy {',
    ...policies,
    '\t}',
    '\treturn false',
    '}',
    '',
    'func validateInput(resource, operation string, input json.RawMessage) error {',
    '\tswitch resource + "." + operation {',
    ...checks,
    '\t}',
    '\treturn model.ErrInvalid',
    '}',
    '',
    'func applyAction(ctx context.Context, call model.Call, row Row) (Row, error) {',
    '\tswitch call.Resource + "." + call.Operation {',
    ...actions,
    '\t}',
    '\treturn nil, model.ErrForbidden',
    '}',
    '',
  ].join('\n');
}
