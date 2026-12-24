import type { BackendCompileResult } from '@srijika/developer-engine';

export function backendCheckSummary(result: BackendCompileResult | null) {
  const count = result?.diagnostics.length ?? null;
  const status = count ? 'failed' : result?.model ? 'passed' : 'incomplete';
  let truncated = (count ?? 0) > 8;
  function clip(text: string, limit: number) {
    if (text.length <= limit) return text;
    truncated = true;
    const prefix = text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '');
    return prefix + '…';
  }
  const diagnostics = (result?.diagnostics ?? []).slice(0, 8).map((entry) => ({
    ...entry,
    code: clip(entry.code, 80),
    file: clip(entry.file, 240),
    message: clip(entry.message, 320),
  }));
  return {
    version: 1,
    status,
    resourceCount: result?.model?.resources.length ?? null,
    diagnosticCount: count,
    diagnostics,
    truncated,
    detail: 'srijika backend check --json',
  };
}
