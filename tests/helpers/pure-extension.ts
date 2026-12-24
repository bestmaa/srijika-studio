// One initial page, no imports. Keep requests below the reply segment at byte 32768.
// run(length) first checks that growth beyond the 256-page ceiling is refused.
export function inspectionFixture(): Uint8Array {
  const reply = new TextEncoder().encode(
    JSON.stringify({ status: 'ok', output: { checked: true } }),
  );
  const n = reply.length;
  if (n >= 64) throw new Error('Fixture requires a one-byte positive signed length.');
  const header = [0, 97, 115, 109, 1, 0, 0, 0];
  const signature = [1, 6, 1, 96, 1, 127, 1, 127];
  const functions = [3, 2, 1, 0];
  const memory = [5, 3, 1, 0, 1];
  const exports = [7, 16, 2, 6, ...Buffer.from('memory'), 2, 0, 3, ...Buffer.from('run'), 0, 0];
  const grow = [65, 128, 2, 64, 0, 65, 127, 71, 4, 64, 0, 11];
  const copy = [65, 0, 65, 128, 128, 2, 65, n, 252, 10, 0, 0, 65, n, 11];
  const code = [10, 30, 1, 28, 0, ...grow, ...copy];
  const data = [11, 8 + n, 1, 0, 65, 128, 128, 2, 11, n, ...reply];
  return new Uint8Array([
    ...header,
    ...signature,
    ...functions,
    ...memory,
    ...exports,
    ...code,
    ...data,
  ]);
}
