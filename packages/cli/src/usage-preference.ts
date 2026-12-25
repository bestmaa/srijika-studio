import { usagePreference } from '@srijika/developer-engine';
import { booleanOption, type ParsedArguments } from './arguments.js';

export async function shouldRecordUsage(
  parsed: ParsedArguments,
  root: string,
): Promise<boolean | 'auto'> {
  const on = booleanOption(parsed, 'record');
  const off = booleanOption(parsed, 'no-record');
  if (on && off) throw new Error('Choose either --record or --no-record.');
  if (on || off) return on;
  // A missing or unsafe local preference must never enable collection.
  return (await usagePreference(root).catch(() => false)) ? 'auto' : false;
}
