export interface LiveQuery {
  selector: string;
  tokens?: number;
  limit?: number;
  revision?: string;
  ack?: string;
}

const fields = new Set(['selector', 'tokens', 'limit', 'revision', 'ack']);

export function validateLiveQuery(value: unknown): asserts value is LiveQuery {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.has(key))
  )
    throw new Error('Expected a compact project query.');
  const q = value as LiveQuery;
  if (
    typeof q.selector !== 'string' ||
    !q.selector.trim() ||
    q.selector.length > 1024 ||
    /[\p{Cc}]/u.test(q.selector)
  )
    throw new Error('Choose a single local selector.');
  for (const [n, max] of [
    [q.limit, 100],
    [q.tokens, 16384],
  ] as const)
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 1 || n > max))
      throw new Error('Invalid live query limit.');
  for (const hash of [q.ack, q.revision])
    if (hash !== undefined && (typeof hash !== 'string' || !/^[0-9a-f]{64}$/u.test(hash)))
      throw new Error('Expected an exact revision or acknowledgement.');
}
