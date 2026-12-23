import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';

const file = 'srijika.rules.json';
export const defaultLineLimit = 28;
export interface BackendRules {
  maxMeaningfulLines?: number;
}
const limit = Type.Integer({ minimum: 1, maximum: 256 * 1024 });
export function lineLimit({ maxMeaningfulLines = defaultLineLimit }: BackendRules) {
  if (!Value.Check(limit, maxMeaningfulLines))
    throw new Error('Invalid maxMeaningfulLines in backend rules.');
  return maxMeaningfulLines;
}
const schema = Type.Object(
  {
    version: Type.Literal(1),
    maxMeaningfulLines: limit,
  },
  { additionalProperties: false },
);

export async function readBackendRules(
  fs: SrijikaProjectFileSystem,
  observe?: (file: string, source: string) => void,
): Promise<BackendRules> {
  if (!(await fs.isRegularFile(file))) return {};
  const { source } = await fs.readText(file, 4096);
  observe?.(file, source);
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error('Invalid JSON in ' + file + '.');
  }
  if (!Value.Check(schema, value))
    throw new Error(
      'Expected version 1 and an integer maxMeaningfulLines from 1 to 262144 in ' + file + '.',
    );
  return { maxMeaningfulLines: value.maxMeaningfulLines };
}
