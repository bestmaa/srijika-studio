import type { Sample, Phase } from './schema.js';

export type Finding = {
  code: string;
  operation: string;
  phase: Phase;
  message: string;
  file?: string;
  line?: number;
  count: number;
};
export function evidence(samples: Sample[]) {
  const store = new Map<string, Finding>();
  for (const sample of samples) {
    const { operation, phase, file, line } = sample;
    const seen = new Set<string>();
    const reads = new Set<string>();
    function add(code: string, message: string) {
      if (seen.has(code)) return;
      seen.add(code);
      const key = JSON.stringify([operation, phase, file, line, code]);
      const item = store.get(key);
      if (item) item.count++;
      else
        store.set(key, {
          code,
          operation,
          phase,
          count: 1,
          message,
          ...(file && line ? { file, line } : {}),
        });
    }
    let freeAt: number | undefined;
    for (const call of [...(sample.calls ?? [])].sort((a, b) => a.startMs - b.startMs)) {
      const key = call.kind + ':' + call.name;
      if (reads.has(key))
        add(
          'repeat-' + call.kind,
          'Repeated ' + call.kind + ' label. Compare arguments and scope before combining reads.',
        );
      reads.add(key);
      if (call.independent && call.durationMs > 0) {
        if (freeAt !== undefined && call.startMs >= freeAt)
          add('serial-reads', 'Independent reads ran in sequence. Check bounded parallel loading.');
        freeAt = Math.min(freeAt ?? Infinity, call.startMs + call.durationMs);
      }
      if (call.kind !== 'query') continue;
      if (call.durationMs > 20)
        add('slow-query', 'A query exceeded 20 ms. Inspect the query plan and waiting time.');
      if (
        call.indexed === false &&
        call.rowsRead !== undefined &&
        call.rowsReturned !== undefined &&
        call.rowsRead >= 100 &&
        call.rowsRead >= 10 * Math.max(1, call.rowsReturned)
      )
        add(
          'index-review',
          'An unindexed scan read at least 100 rows and at least ten times its result. Review the plan before changing indexes.',
        );
    }
  }
  return [...store.values()];
}
