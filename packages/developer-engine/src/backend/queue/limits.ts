export function integer(n: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new RangeError('Invalid queue parameter.');
  return n;
}
export function identifier(id: string): string {
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    /\p{Cc}/u.test(id) ||
    Buffer.from(id).toString() !== id ||
    Buffer.byteLength(id) > 200
  )
    throw new Error('Invalid job ID.');
  return id;
}
export function payload(value: unknown): string {
  const text = JSON.stringify(normalize(value, 0));
  if (Buffer.byteLength(text) > 65536) throw new Error('Job payload exceeds 64 KiB.');
  return text;
}
function normalize(value: unknown, depth: number): unknown {
  if (depth > 32) throw new Error('Job payload nesting exceeds 32 levels.');
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    Number.isFinite(value)
  )
    return value;
  if (Array.isArray(value)) return Array.from(value, (item: unknown) => normalize(item, depth + 1));
  if (
    typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  )
    throw new Error('Job payload must be JSON data.');
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, normalize((value as Record<string, unknown>)[key], depth + 1)]),
  );
}
