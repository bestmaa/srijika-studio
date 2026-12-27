import { addAbortListener } from 'node:events';
import type { ReadScope } from '../data.js';

export function limit(value: number, maximum: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
    throw new RangeError('Invalid read limit.');
  return value;
}

export function label(value: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 512)
    throw new TypeError('Invalid read key or scope.');
  return value;
}

export function snapshot(scope: ReadScope): ReadScope {
  return Object.freeze({
    tenant: label(scope.tenant),
    actor: label(scope.actor),
    permissions: label(scope.permissions),
  });
}

export function cancellation(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException('Read cancelled.', 'AbortError');
}

export function waitFor<T>(signal: AbortSignal, task: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const listener = addAbortListener(signal, () => reject(cancellation(signal)));
    void task.then(resolve, reject).finally(() => listener[Symbol.dispose]());
  });
}

export function cancellable<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(cancellation(signal));
  return waitFor(
    signal,
    Promise.resolve().then(() => {
      signal.throwIfAborted();
      return work();
    }),
  );
}
