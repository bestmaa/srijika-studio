import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { readRulesFile } from '../product-rules/policy.js';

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

export async function readBackendRules(
  fs: SrijikaProjectFileSystem,
  observe?: (file: string, source: string) => void,
): Promise<BackendRules> {
  const rules = await readRulesFile(fs, observe);
  if (!rules) return {};
  // The product budget is independent of the existing backend limit.
  if (rules.version === 2) return rules.backend ?? {};
  return { maxMeaningfulLines: rules.maxMeaningfulLines };
}
