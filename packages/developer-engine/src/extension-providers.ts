import type { ExtensionRequest, ExtensionResult } from './extension.js';

export type ProviderKind = 'context' | 'build' | 'test';
export interface ProviderSource {
  file: string;
  text: string;
}
export interface ProviderInput {
  version: 1;
  subject: string;
  sources: readonly ProviderSource[];
}
export type ProviderOutput =
  | { kind: 'context'; references: readonly { file: string; line: number }[] }
  | { kind: 'build'; outputs: readonly { name: string; text: string }[] }
  | { kind: 'test'; passed: number; failed: number; skipped: number };

function invalid(): never {
  throw new Error('Invalid optional provider contract.');
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== 'string') invalid();
  return value;
}
function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 100000)
    invalid();
  return value;
}
function label(value: unknown): string {
  const name = string(value);
  if (!/^[a-z][a-z0-9_-]{0,63}$/u.test(name)) invalid();
  return name;
}
function rows(value: unknown, max: number): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > max) invalid();
  return value.map(record);
}
export function readProviderInput(request: ExtensionRequest): ProviderInput {
  const input = record(request.input);
  if (input['version'] !== 1 || !['context', 'build', 'test'].includes(request.capability))
    invalid();
  const sources = rows(input['sources'], 8).map((s) => {
    const file = string(s['file']),
      text = string(s['text']);
    if (
      file.length > 256 ||
      !file.split('/').every((k) => /^[A-Za-z0-9_+-][A-Za-z0-9_.+-]*$/.test(k)) ||
      Buffer.byteLength(text) > 16384
    )
      invalid();
    return { file, text };
  });
  if (new Set(sources.map((s) => s.file)).size !== sources.length) invalid();
  return { version: 1, subject: label(input['subject']), sources };
}
export function readProviderOutput(
  request: ExtensionRequest,
  result: ExtensionResult,
): ProviderOutput {
  if (
    result.status !== 'ok' ||
    result.id !== request.id ||
    result.revision !== request.project.revision ||
    result.extension !== request.extension ||
    result.protocol !== 1 ||
    result.graph ||
    result.diagnostics?.length
  )
    invalid();
  const output = record(result.output);
  if (output['kind'] !== request.capability) invalid();
  const input = readProviderInput(request);
  switch (output['kind']) {
    case 'context': {
      const references = rows(output['references'], 32).map((r) => {
        const file = string(r['file']),
          line = count(r['line']);
        const source = input.sources.find((s) => s.file === file);
        if (!source || line < 1 || line > source.text.split(/\r?\n/u).length) invalid();
        return { file, line };
      });
      return { kind: 'context', references };
    }
    case 'build': {
      const outputs = rows(output['outputs'], 8).map((o) => ({
        name: label(o['name']),
        text: string(o['text']),
      }));
      if (
        !outputs.length ||
        new Set(outputs.map((o) => o.name)).size !== outputs.length ||
        outputs.some((o) => Buffer.byteLength(o.text) > 16384)
      )
        invalid();
      return { kind: 'build', outputs };
    }
    case 'test': {
      const passed = count(output['passed']),
        failed = count(output['failed']),
        skipped = count(output['skipped']);
      if (passed + failed + skipped === 0) invalid();
      return { kind: 'test', passed, failed, skipped };
    }
    default:
      return invalid();
  }
}
