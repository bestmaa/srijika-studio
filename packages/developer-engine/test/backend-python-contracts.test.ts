import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { compileBackend } from '../src/backend/compiler.js';
import { createBackendIR } from '../src/backend/ir.js';
import { pythonActionType, pythonContracts } from '../src/backend/python-contracts.js';

const python = process.env['SRIJIKA_TEST_PYTHON'] ?? '';
const file = 'src/features/orders/orders.resource.ts';

function example() {
  const source = readFileSync(
    new URL('../../../examples/go-orders/' + file, import.meta.url),
    'utf8',
  );
  const { model, diagnostics } = compileBackend([
    { path: file, source },
    {
      path: 'src/features/orders/operations/cancel/cancel.action.ts',
      source: 'throw new Error();',
    },
    {
      path: 'src/features/class_item/class_item.resource.ts',
      source: [
        'export default {',
        'id:"class_item", fields:{id:{type:"uuid",primary:true},',
        'class:{type:"text",required:true},class_:{type:"integer",private:true}},',
        'operations:{"send-now":{policy:"staff",input:{from:{type:"boolean"}}},',
        'custom:{policy:"staff"},empty:{policy:"staff",input:{}}}};',
      ].join('\n'),
    },
    ...['send-now', 'custom', 'empty'].map((name) => ({
      path: 'src/features/class_item/operations/' + name + '/' + name + '.action.ts',
      source: 'throw new Error();',
    })),
  ]);
  expect(diagnostics).toEqual([]);
  return createBackendIR(model!);
}

it('keeps the source deterministic across resource, field and operation ordering', () => {
  const ir = example();
  const original = structuredClone(ir);
  const source = pythonContracts(ir);
  expect(ir).toEqual(original);
  for (const r of ir.resources.reverse()) {
    r.fields = Object.fromEntries(Object.entries(r.fields).reverse());
    r.operations = Object.fromEntries(Object.entries(r.operations).reverse());
  }
  expect(pythonContracts(ir)).toBe(source);
  expect(source).not.toContain('Any');
  expect(source).not.toMatch(/(?:Create|Update|Query|List)_class_item/);
  expect(source.match(/"internal_note"/g)).toHaveLength(1);
  expect(source).toContain('Action_class_item_custom: t.TypeAlias = dict[str, object]');
  expect(source).toContain('Action_class_item_empty = t.TypedDict(');
  expect(pythonActionType('class_item', 'send-now')).toBe('Action_class_item_sendHnow');
  expect(pythonActionType('class', 'item-send-now')).not.toBe(
    pythonActionType('class_item', 'send-now'),
  );
});

it('marks only writable inputs as optional or nullable and keeps private keys out of responses', () => {
  const source = pythonContracts(example());
  function shape(name: string) {
    const start = source.indexOf(name + ' = t.TypedDict(');
    expect(start).toBeGreaterThanOrEqual(0);
    return source.slice(start, source.indexOf('})', start));
  }
  const create = shape('Create_orders');
  expect(create).toContain('"note": str,');
  expect(create).toContain('"paid": t.NotRequired[bool | None]');
  expect(create).not.toMatch(/"id"|internal_note/);
  const update = shape('Update_orders');
  expect(update).toContain('"note": t.NotRequired[str]');
  expect(update).toContain('"amount": t.NotRequired[int | None]');
  expect(update).not.toMatch(/"id"|internal_note/);
  expect(shape('Public_orders')).not.toContain('internal_note');
  expect(shape('Row_orders')).toContain('"internal_note": str | None');
  expect(shape('Action_orders_cancel')).toContain('"reason": str,');
  expect(shape('Action_class_item_sendHnow')).toContain('"from": t.NotRequired[bool | None]');
});

it.runIf(python)('loads only standard Python types and preserves wire keys and envelopes', () => {
  const assertions = [
    'assert Row_class_item.__required_keys__ == {"id", "class", "class_"}',
    'assert Public_class_item.__required_keys__ == {"id", "class"}',
    'assert Row_orders.__optional_keys__ == set()',
    'assert Public_orders.__required_keys__ == {"id", "amount", "paid", "placed", "note"}',
    'assert Create_orders.__required_keys__ == {"note"}',
    'assert Update_orders.__optional_keys__ == {"note", "amount", "paid", "placed"}',
    'assert Action_class_item_sendHnow.__optional_keys__ == {"from"}',
    'assert Action_class_item_empty.__annotations__ == {}',
    'assert t.get_type_hints(Query_orders)["sort"] == t.Literal["note", "-note"]',
    'assert t.get_type_hints(Query_orders)["filter.note"] is str',
    'assert t.get_type_hints(Result_orders) == {"data": Public_orders}',
    'assert t.get_type_hints(List_orders) == {"data": list[Public_orders], "page": Page}',
    'assert t.get_type_hints(Page) == {"limit": int, "offset": int, "hasMore": bool}',
    'assert t.get_type_hints(ErrorBody) == {"error": str}',
  ];
  const result = spawnSync(python, ['-I', '-S', '-B', '-'], {
    input: pythonContracts(example()) + '\n' + assertions.join('\n') + '\n',
    encoding: 'utf8',
    timeout: 10000,
  });
  if (result.error) throw result.error;
  expect(result.status, result.stderr).toBe(0);
});
