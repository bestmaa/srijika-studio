import type { SrijikaProjectFileSystem } from '@srijika/developer-engine';

export const targets = ['typescript', 'rust', 'go', 'python', 'browser', 'custom'] as const;
export type Phase = 'cold' | 'warm';
export interface Call {
  kind: 'api' | 'query';
  name: string;
  startMs: number;
  durationMs: number;
  independent?: boolean;
  indexed?: boolean;
  rowsRead?: number;
  rowsReturned?: number;
}
export interface Sample {
  operation: string;
  phase: Phase;
  durationMs: number;
  failed?: boolean;
  bytes?: number;
  calls?: Call[];
  file?: string;
  line?: number;
}
export interface Trace {
  version: 1;
  target: (typeof targets)[number];
  samples: Sample[];
}

export function ensure(ok: unknown, kind: string): asserts ok {
  if (!ok) throw new Error('Invalid performance ' + kind + '. See the performance guide.');
}

export function record(
  value: unknown,
  keys: string[],
  kind: string,
): asserts value is Record<string, unknown> {
  ensure(
    typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => keys.includes(key)),
    kind,
  );
}

export function label(value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,79}$/u.test(value);
}
export function number(value: unknown, integer = false) {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    (integer ? Number.isSafeInteger(value) : value <= 86_400_000)
  );
}
function call(value: unknown): asserts value is Call {
  record(
    value,
    ['kind', 'name', 'startMs', 'durationMs', 'rowsRead', 'rowsReturned', 'indexed', 'independent'],
    'call fields',
  );
  ensure(
    (value['kind'] === 'api' || value['kind'] === 'query') &&
      label(value['name']) &&
      number(value['startMs']) &&
      number(value['durationMs']),
    'call timing',
  );
  if ('independent' in value) ensure(typeof value['independent'] === 'boolean', 'independence');
  for (const key of ['rowsRead', 'rowsReturned', 'indexed'])
    if (key in value)
      ensure(
        value['kind'] === 'query' &&
          (key === 'indexed' ? typeof value[key] === 'boolean' : number(value[key], true)),
        'query evidence',
      );
}

function location(value: Record<string, unknown>) {
  if (!('file' in value || 'line' in value)) return;
  ensure(
    typeof value['file'] === 'string' &&
      value['file'].length <= 220 &&
      value['file'].split('/').every((part) => /^[\w@-][\w@.-]*$/.test(part)) &&
      number(value['line'], true) &&
      value['line'] !== 0 &&
      Number(value['line']) <= 2147483647,
    'source location',
  );
}
export function trace(value: unknown): Trace {
  record(value, ['version', 'target', 'samples'], 'trace fields');
  ensure(
    value['version'] === 1 &&
      targets.some((t) => t === value['target']) &&
      Array.isArray(value['samples']) &&
      value['samples'].length > 0 &&
      value['samples'].length <= 5000,
    'trace',
  );
  for (const s of value['samples'] as unknown[]) {
    record(
      s,
      ['operation', 'phase', 'durationMs', 'bytes', 'failed', 'file', 'line', 'calls'],
      'sample fields',
    );
    ensure(
      label(s['operation']) &&
        (s['phase'] === 'warm' || s['phase'] === 'cold') &&
        number(s['durationMs']),
      'sample',
    );
    if ('bytes' in s) ensure(number(s['bytes'], true), 'bytes');
    if ('failed' in s) ensure(typeof s['failed'] === 'boolean', 'outcome');
    location(s);
    if ('calls' in s) {
      ensure(Array.isArray(s['calls']) && s['calls'].length <= 128, 'calls');
      for (const c of s['calls'] as unknown[]) {
        call(c);
        ensure(c.startMs + c.durationMs <= Number(s['durationMs']) + 0.001, 'call outside sample');
      }
    }
  }
  return value as unknown as Trace;
}

export async function readJson(fs: SrijikaProjectFileSystem, path: string): Promise<unknown> {
  ensure((await fs.inspectRegularFile(path)).nlink === 1, 'file');
  const { source } = await fs.readText(path, 2 * 1024 * 1024);
  try {
    return JSON.parse(source) as unknown;
  } catch {
    throw new Error('Expected a JSON performance file.');
  }
}
