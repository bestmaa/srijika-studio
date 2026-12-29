import { digest } from '../backend/impact.js';
import { validCount } from '../local/usage-store.js';
import { createUsageRecorder, responseUsage, type RecordingResult } from '../usage.js';
import type { WorkUsage } from '../work-budget.js';
import type { PolicyProvider } from './types.js';

export function accounting(root: string, measured: WorkUsage, source?: PolicyProvider) {
  if (!source) return { measured, save: () => Promise.resolve('none' as const) };
  const { provider, model, task, response } = source;
  const adapter = source.adapter ?? responseUsage;
  const actual: WorkUsage =
    measured.durationMs === undefined ? {} : { durationMs: measured.durationMs };
  const missing = { measured: actual, save: () => Promise.resolve('unavailable' as const) };
  try {
    const item = structuredClone(adapter.measure(response));
    if (
      !item ||
      typeof item.requestId !== 'string' ||
      !item.requestId.trim() ||
      item.requestId.length > 1024
    )
      return missing;
    const {
      requestId,
      inputTokens,
      outputTokens,
      reasoningTokens,
      cachedInputTokens,
      reportedUSD,
    } = item;
    if (
      (cachedInputTokens !== undefined &&
        (!validCount(cachedInputTokens) ||
          !validCount(inputTokens) ||
          cachedInputTokens > inputTokens)) ||
      (reasoningTokens !== undefined &&
        (!validCount(reasoningTokens) ||
          !validCount(outputTokens) ||
          reasoningTokens > outputTokens))
    )
      return missing;
    const recorder = createUsageRecorder({
      project: root,
      provider,
      task,
      ...(model === undefined ? {} : { model }),
      adapter: { measure: () => item },
    });
    if (validCount(inputTokens) && validCount(outputTokens))
      actual.tokens = inputTokens + outputTokens;
    if (typeof reportedUSD === 'number' && reportedUSD >= 0 && reportedUSD <= 1000000) {
      actual.costMicros = Math.ceil(reportedUSD * 1_000_000);
      actual.priceSource = 'receipt';
    }
    const receipt = digest(provider + '\0' + requestId);
    return {
      measured: actual,
      receipt,
      async save(): Promise<RecordingResult> {
        try {
          return await recorder.record(undefined);
        } catch {
          return 'unavailable';
        }
      },
    };
  } catch {
    return missing;
  }
}
