import {
  createExtensionRequest,
  encodeExtensionRequest,
  parseExtensionManifest,
  parseExtensionResult,
  type ExtensionCapability,
  type ExtensionManifest,
  type ExtensionRequestOptions,
  type ExtensionResult,
} from './extension.js';

export type ExtensionProbe = ExtensionRequestOptions & {
  verify?: (result: ExtensionResult) => boolean;
};
export interface ExtensionCheck {
  capability: ExtensionCapability;
  status: 'passed' | 'missing' | 'failed' | 'unsupported' | 'timeout';
}
export interface ExtensionConformance {
  protocol: 1;
  ok: boolean;
  checks: ExtensionCheck[];
}
export type ExtensionTransport = (line: string, signal: AbortSignal) => string | Promise<string>;

/** The caller supplies and controls a trusted test transport. Never discover or launch a process here. */
export async function checkExtension(
  manifest: ExtensionManifest,
  transport: ExtensionTransport,
  probes: readonly ExtensionProbe[],
): Promise<ExtensionConformance> {
  const declared = parseExtensionManifest(manifest);
  if (probes.length > 64 || new Set(probes.map((p) => p.id)).size !== probes.length)
    throw new Error('Use at most 64 distinct extension probes.');
  const checks: ExtensionCheck[] = [];
  for (const capability of declared.capabilities) {
    if (!probes.some((probe) => probe.capability === capability))
      checks.push({ capability, status: 'missing' });
  }
  const cases = probes.map(({ verify, ...options }) => ({
    verify,
    request: createExtensionRequest(declared, options),
  }));
  for (const { verify, request } of cases) {
    const { capability } = request;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Timeout'));
      }, request.limits.timeoutMs);
    });
    try {
      const text = await Promise.race([
        timeout,
        transport(encodeExtensionRequest(request), controller.signal),
      ]);
      const result = parseExtensionResult(text, request);
      const status =
        result.status === 'ok'
          ? !verify || verify(result) === true
            ? 'passed'
            : 'failed'
          : result.status;
      checks.push({ capability, status });
    } catch {
      checks.push({ capability, status: controller.signal.aborted ? 'timeout' : 'failed' });
    } finally {
      clearTimeout(timer);
    }
  }
  return { protocol: 1, ok: checks.every((check) => check.status === 'passed'), checks };
}
