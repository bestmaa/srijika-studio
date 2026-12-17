export interface Batch {
  kind: 'json' | 'queue' | 'gateway';
  count: number;
  concurrency: number;
}

export function parse(line: string) {
  const spec = JSON.parse(line) as Batch;
  const { kind, count, concurrency } = spec;
  if (
    !['json', 'gateway', 'queue'].includes(kind) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > (kind === 'queue' ? 1024 : 10000) ||
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > 16
  )
    throw new Error('Invalid batch.');
  return spec;
}
