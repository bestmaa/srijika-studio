import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Row } from '../runtime-bindings.js';

export function digest(secret: Buffer, text: string) {
  return createHmac('sha256', secret).update(text).digest('hex');
}
export function encode(secret: Buffer, key: string, until: number, row: Row) {
  const dates = Object.keys(row).filter((k) => row[k] instanceof Date);
  const json = JSON.stringify({ until, row, dates });
  if (Buffer.byteLength(json) > 1048576) return;
  return digest(secret, key + '\n' + json) + json;
}
export function decode(
  secret: Buffer,
  key: string,
  value: unknown,
  ttlMs: number,
): Row | undefined {
  if (typeof value !== 'string' || value.length <= 64 || value.length > 1048640) return;
  const json = value.slice(64);
  const signature = Buffer.from(value.slice(0, 64));
  if (
    signature.length !== 64 ||
    !timingSafeEqual(signature, Buffer.from(digest(secret, key + '\n' + json)))
  )
    return;
  const { until, row, dates } = JSON.parse(json) as { until: number; row: Row; dates: string[] };
  const left = until - Date.now();
  if (left <= 0 || left > ttlMs) return;
  for (const k of dates) row[k] = new Date(String(row[k]));
  return row;
}
