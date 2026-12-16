import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compileBackend } from '../src/backend/compiler.js';
import { readGateways } from '../src/backend/gateway-contract.js';
import { createBackendIR, parseBackendIR, serializeBackendIR } from '../src/backend/ir.js';

const python = process.env['SRIJIKA_TEST_PYTHON'] ?? '';
const fixtures = new URL('../../../tests/fixtures/backend/', import.meta.url);
const reader = fileURLToPath(new URL('ir-reader.py', fixtures));
const extension = `
    class: { type: 'boolean', required: true },
    issued: { type: 'timestamp' },
`;

async function orders(extra = '') {
  const source = readFileSync(new URL('orders/orders.resource.ts', fixtures), 'utf8');
  const { model, diagnostics } = compileBackend([
    {
      path: 'src/features/orders/orders.resource.ts',
      source: source.replace('fields: {', 'fields: {' + extra),
    },
    {
      path: 'src/features/orders/operations/cancel/cancel.action.ts',
      source: "throw new Error('Unexpected action execution');",
    },
  ]);
  if (!model) throw new Error(JSON.stringify(diagnostics));
  const root = fileURLToPath(new URL('orders/', fixtures));
  return createBackendIR(model, await readGateways(root, model));
}

function read(input: string, ...args: string[]) {
  const result = spawnSync(python, ['-I', '-S', reader, ...args], {
    encoding: 'utf8',
    timeout: 5000,
    input,
  });
  if (result.error) throw result.error;
  return result;
}

describe.skipIf(!python)('Python standard library IR reader', () => {
  it.each([
    ['Orders', ''],
    ['Orders with a Python keyword', extension],
  ])('round-trips %s through a separate process', async (_, extra) => {
    const ir = await orders(extra);
    const result = read(JSON.stringify(ir, null, 2));
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe(serializeBackendIR(ir));
    expect(parseBackendIR(JSON.parse(result.stdout))).toEqual(ir);
  });

  it('maps Python keywords locally and preserves omitted fields, nulls and scalar boundaries', async () => {
    const ir = await orders(extension);
    const id = '550e8400-e29b-41d4-a716-446655440000';
    const row = {
      id,
      class: false,
      note: 'थाली',
      issued: '2024-02-29T23:59:59.001Z',
      cancel_count: -2147483648,
      shipping_cents: 2147483647,
      status: null,
    };
    const sample = (values: object) => read(JSON.stringify({ ir, row: values }), '--row', 'orders');
    const full = sample(row);
    expect(full.status, full.stderr).toBe(0);
    expect(JSON.parse(full.stdout)).toStrictEqual({
      id,
      class_: false,
      note: row.note,
      issued: row.issued,
      cancel_count: row.cancel_count,
      shipping_cents: row.shipping_cents,
      status: null,
    });
    const omitted = sample({ id, class: true });
    expect(omitted.status, omitted.stderr).toBe(0);
    expect(JSON.parse(omitted.stdout)).toStrictEqual({ id, class_: true });
  });

  it('rejects incompatible scalar values at their wire paths without coercion', async () => {
    const ir = await orders(extension);
    const valid = { id: '550e8400-e29b-41d4-a716-446655440000', class: true };
    const invalid: [string, unknown][] = [
      ['id', null],
      ['id', '550e8400e29b41d4a716446655440000'],
      ['class', undefined],
      ['class', null],
      ['class', 1],
      ['class', 'true'],
      ['note', false],
      ['cancel_count', true],
      ['cancel_count', '2'],
      ['cancel_count', -2147483649],
      ['shipping_cents', 2147483648],
      ['issued', '2023-02-29T00:00:00.000Z'],
      ['issued', '2024-02-29T12:00:00'],
      ['unexpected', 123],
    ];
    for (const [key, value] of invalid) {
      const row = { ...valid, [key]: value };
      const result = read(JSON.stringify({ ir, row }), '--row', 'orders');
      expect(result.status, key).toBe(1);
      expect(result.stderr).toContain('orders.' + key + ':');
      expect(result.stdout).toBe('');
    }
  });

  it('rejects ambiguous symbols, duplicate keys and unsupported versions', async () => {
    const ir = await orders(extension + "    class_: { type: 'text' },");
    const row = { id: '550e8400-e29b-41d4-a716-446655440000', class: true };
    const collision = read(JSON.stringify({ ir, row }), '--row', 'orders');
    expect(collision.status).toBe(1);
    expect(collision.stderr).toContain('orders.class: invalid or conflicting Python identifier');
    const duplicate = read('{"kind":"srijika.backend","version":1,"version":1}');
    expect(duplicate.status).toBe(1);
    expect(duplicate.stderr).toContain('duplicate JSON key: version');
    for (const version of [2, true, '1']) {
      const result = read(JSON.stringify({ ...ir, version }));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('unsupported backend IR kind or version');
    }
  });
});
