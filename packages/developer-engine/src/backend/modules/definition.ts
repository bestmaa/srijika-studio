import type { BackendField } from '../model.js';

export interface ModuleDefinition {
  name: string;
  version: number;
  depends: readonly string[];
  resources: Record<string, Record<string, BackendField>>;
  files: Record<string, string>;
  page?: string;
}

export function orderModules(requested: string[], catalog: readonly ModuleDefinition[]) {
  const active = new Set<string>();
  const ordered = new Map<string, ModuleDefinition>();
  function visit(name: string) {
    if (active.has(name)) throw new Error('Module dependency cycle at ' + name);
    if (ordered.has(name)) return;
    const item = catalog.find((m) => m.name === name);
    if (!item) throw new Error('Unknown module prerequisite: ' + name);
    active.add(name);
    item.depends.forEach(visit);
    active.delete(name);
    ordered.set(name, item);
  }
  requested.forEach(visit);
  return [...ordered.values()];
}

export function resource(id: string, fields: Record<string, BackendField>) {
  const lines = Object.entries(fields).map(
    ([name, field]) =>
      '    ' + name + ': ' + JSON.stringify({ required: true, private: true, ...field }) + ',',
  );
  return [
    'export default {',
    "  id: '" + id + "',",
    '  fields: {',
    "    id: { type: 'uuid', primary: true },",
    ...lines,
    '  },',
    '  operations: {},',
    '} as const;',
    '',
  ].join('\n');
}

export const text = { type: 'text' } as const;
export const unique = { type: 'text', unique: true } as const;
export const integer = { type: 'integer' } as const;
export const relation = (table: string) => ({ type: 'uuid', references: table + '.id' }) as const;
