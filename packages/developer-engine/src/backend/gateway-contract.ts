import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendModel } from './model.js';
import { OperationError, type Row } from './operation-types.js';

type Scalar = 'text' | 'integer' | 'boolean';
type Shape = Record<string, Scalar>;
export interface GatewayContract {
  mode: 'http' | 'native';
  input: Shape;
  output: Shape;
  operations: string[];
  timeoutMs: number;
  concurrency: number;
  manifest?: string;
}
export type GatewayBinding =
  { url: string; headers?: Record<string, string> } | { executables: Record<string, string> };
export type GatewayCall = (name: string, input: Row) => Promise<Row>;
export const gatewayFile = 'srijika.gateways.json';
export const maxFrame = 65536;
const name = /^[a-z][a-z0-9_-]{0,62}$/;
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function shape(v: unknown): v is Shape {
  return (
    record(v) &&
    Object.keys(v).length <= 32 &&
    Object.entries(v).every(
      ([k, type]) =>
        name.test(k) &&
        !['constructor', 'prototype'].includes(k) &&
        ['text', 'integer', 'boolean'].includes(String(type)),
    )
  );
}
export function validateGatewayValues(v: unknown, schema: Shape, output = false): Row {
  if (
    !record(v) ||
    Object.keys(v).length !== Object.keys(schema).length ||
    Object.entries(schema).some(([key, t]) => {
      const value = v[key];
      return (
        !Object.hasOwn(v, key) ||
        (t === 'integer'
          ? !Number.isSafeInteger(value)
          : t === 'text'
            ? typeof value !== 'string' || Buffer.byteLength(value) > 16384
            : typeof value !== 'boolean')
      );
    })
  )
    throw new OperationError(
      output ? 502 : 400,
      output ? 'Invalid gateway response.' : 'Invalid gateway input.',
    );
  return v;
}

export async function readGateways(root: string, model: BackendModel) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const result = new Map<string, GatewayContract>();
  if (!(await fs.isRegularFile(gatewayFile))) return result;
  const v: unknown = JSON.parse((await fs.readText(gatewayFile, 256 * 1024)).source);
  if (
    !record(v) ||
    v['version'] !== 1 ||
    !record(v['gateways']) ||
    Object.keys(v['gateways']).length > 64
  )
    throw new Error('Invalid gateway manifest version or entries.');
  for (const [id, g] of Object.entries(v['gateways'])) {
    if (
      !name.test(id) ||
      !record(g) ||
      !['native', 'http'].includes(String(g['mode'])) ||
      !shape(g['input']) ||
      !shape(g['output'])
    )
      throw new Error('Invalid gateway contract: ' + id);
    const operations = g['operations'],
      timeoutMs = g['timeoutMs'] ?? 3000,
      concurrency = g['concurrency'] ?? 1;
    if (
      !Array.isArray(operations) ||
      operations.length > 128 ||
      !operations.every(
        (k) =>
          typeof k === 'string' &&
          model.resources.some((r) =>
            Object.keys(r.operations).some(
              (op) =>
                !['list', 'read', 'create', 'update', 'delete'].includes(op) &&
                r.id + '.' + op === k,
            ),
          ),
      )
    )
      throw new Error('Unknown custom operation in gateway ' + id);
    if (
      typeof timeoutMs !== 'number' ||
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > 30000 ||
      typeof concurrency !== 'number' ||
      !Number.isSafeInteger(concurrency) ||
      concurrency < 1 ||
      concurrency > 16
    )
      throw new Error('Invalid timeout or concurrency: ' + id);
    const manifest = g['manifest'];
    if (
      manifest !== undefined &&
      (typeof manifest !== 'string' || !/^gateways\/[a-z0-9_-]+\.manifest\.json$/.test(manifest))
    )
      throw new Error('Invalid external dependency manifest path.');
    result.set(id, {
      mode: g['mode'] as 'http' | 'native',
      input: g['input'],
      output: g['output'],
      operations: operations as string[],
      timeoutMs,
      concurrency,
      ...(typeof manifest === 'string' && { manifest }),
    });
  }
  return result;
}

export async function externalDependencies(fs: SrijikaProjectFileSystem, file: string) {
  const v: unknown = JSON.parse((await fs.readText(file, 64 * 1024)).source);
  if (
    !record(v) ||
    v['version'] !== 1 ||
    !Array.isArray(v['dependencies']) ||
    v['dependencies'].length > 128 ||
    !v['dependencies'].every((d) => typeof d === 'string' && name.test(d))
  )
    throw new Error('Incompatible external dependency manifest.');
  return v['dependencies'] as string[];
}
