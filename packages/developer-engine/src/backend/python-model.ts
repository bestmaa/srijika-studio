import type { BackendIR } from './ir.js';
import type { BackendField } from './model.js';

const quote = (value: string) => JSON.stringify(value);
function mapping(fields: Record<string, BackendField>) {
  const flags = ['primary', 'required', 'private', 'writable', 'filter', 'sort'] as const;
  const values = Object.entries(fields).map(([name, field]) => {
    const args = [
      quote(field.type),
      ...flags.filter((key) => field[key]).map((key) => key + '=True'),
    ];
    return quote(name) + ': Field(' + args.join(', ') + ')';
  });
  return '{' + values.join(', ') + '}';
}

export function pythonModel(ir: BackendIR) {
  const lines = ['from .runtime import Field, Route', ''];
  const routes: string[] = [];
  for (const { id, fields, operations } of ir.resources) {
    for (const [key, field] of Object.entries(fields)) {
      if (field.references || (field.unique && !field.primary))
        throw new Error('In-memory storage cannot enforce constraints on ' + id + '.' + key + '.');
      if (operations['create'] && field.required && !field.writable && !field.primary)
        throw new Error('Missing default for required field ' + id + '.' + key + '.');
    }
    const local = '_fields_' + id;
    if (!Object.keys(operations).length) continue;
    lines.push(local + ' = ' + mapping(fields));
    for (const [name, op] of Object.entries(operations)) {
      const args = [
        quote(op.method),
        quote(op.path),
        quote(id),
        quote(name),
        quote(op.policy),
        String(op.success),
        local,
      ];
      if (op.action) args.push('action=' + quote(op.action));
      if (op.input) args.push('inputs=' + mapping(op.input));
      routes.push('    Route(' + args.join(', ') + '),');
    }
  }
  if (!routes.length) throw new Error('Enable at least one Python operation.');
  return [...lines, '', 'ROUTES: tuple[Route, ...] = (', ...routes, ')', ''].join('\n');
}
