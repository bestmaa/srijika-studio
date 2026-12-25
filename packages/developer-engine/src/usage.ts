import { createHash } from 'node:crypto';
import { saveUsage, taskName, usageTag, validCount } from './local/usage-store.js';

export type UsageTask = 'context' | 'graph' | 'implementation' | 'review' | 'tests' | 'build';

/** Input includes cached input. Output includes reasoning. Omit unavailable details. */
export interface UsageMeasurement {
  requestId: string;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  reportedUSD?: number;
}

export interface UsageAdapter<Response> {
  measure(response: Response): UsageMeasurement | null;
}

export interface RecorderOptions<Response> {
  project: string;
  task: UsageTask;
  provider: string;
  model?: string;
  feature?: string;
  adapter: UsageAdapter<Response>;
}

export type RecordingResult = 'recorded' | 'duplicate' | 'unavailable';

export interface UsageRecorder<Response> {
  record(response: Response): Promise<RecordingResult>;
  /** Preserve a successful request even when local recording fails. */
  run<T extends Response>(
    send: () => Promise<T>,
    onRecordingError: (error: unknown) => void,
  ): Promise<T>;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function count(value: unknown) {
  if (value == null) return undefined;
  if (!validCount(value)) throw new Error('Invalid response token count.');
  return value;
}

function requiredId(id: unknown) {
  if (typeof id !== 'string' || !id.trim() || id.length > 1024)
    throw new Error('Usage recording requires a stable response identifier.');
  return id;
}

/** Read final usage objects with input/output or prompt/completion counters. */
export const responseUsage: UsageAdapter<unknown> = {
  measure(value) {
    const response = object(value);
    const usage = object(response?.['usage']);
    if (!usage) return null;
    const input = count(usage['input_tokens'] ?? usage['prompt_tokens']);
    const output = count(usage['output_tokens'] ?? usage['completion_tokens']);
    if (input === undefined && output === undefined) return null;
    const inputDetails = object(usage['input_tokens_details'] ?? usage['prompt_tokens_details']);
    const outputDetails = object(
      usage['output_tokens_details'] ?? usage['completion_tokens_details'],
    );
    const cached = count(inputDetails?.['cached_tokens']);
    const reasoning = count(outputDetails?.['reasoning_tokens']);
    return {
      requestId: requiredId(response?.['id']),
      ...(input !== undefined && { inputTokens: input }),
      ...(cached !== undefined && { cachedInputTokens: cached }),
      ...(output !== undefined && { outputTokens: output }),
      ...(reasoning !== undefined && { reasoningTokens: reasoning }),
    };
  },
};

export function createUsageRecorder<Response>(
  options: RecorderOptions<Response>,
): UsageRecorder<Response> {
  const { project, adapter } = options;
  const provider = usageTag(options.provider);
  const labels = {
    provider,
    task: taskName(options.task),
    ...(options.model !== undefined && { model: usageTag(options.model) }),
    ...(options.feature !== undefined && { feature: usageTag(options.feature) }),
  };
  async function record(response: Response, elapsedMs: number | null): Promise<RecordingResult> {
    const usage = adapter.measure(response);
    if (usage === null) return 'unavailable';
    const total = count(usage.inputTokens);
    const cached = count(usage.cachedInputTokens);
    const output = count(usage.outputTokens);
    const reasoning = count(usage.reasoningTokens);
    if (cached !== undefined && (total === undefined || cached > total))
      throw new Error('Cached input must be part of total input.');
    if (reasoning !== undefined && (output === undefined || reasoning > output))
      throw new Error('Reasoning must be part of total output.');
    if (total === undefined && output === undefined) return 'unavailable';
    const requestHash = createHash('sha256')
      .update(provider)
      .update('\0')
      .update(requiredId(usage.requestId))
      .digest('hex');
    const saved = await saveUsage(project, {
      ...labels,
      at: Date.now(),
      elapsedMs,
      requestHash,
      bytes: null,
      parsed: null,
      reused: null,
      input: total === undefined || cached === undefined ? null : total - cached,
      cached: cached ?? null,
      output: output ?? null,
      ...(total !== undefined && { totalInput: total }),
      ...(reasoning !== undefined && { reasoning }),
      ...(usage.reportedUSD !== undefined && { reportedUSD: usage.reportedUSD }),
    });
    return saved ? 'recorded' : 'duplicate';
  }
  return {
    record: (response) => record(response, null),
    async run(send, onRecordingError) {
      const start = performance.now();
      const response = await send();
      try {
        await record(response, Math.round(performance.now() - start));
      } catch (error) {
        onRecordingError(error);
      }
      return response;
    },
  };
}
