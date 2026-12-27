import type { ReadOptions, ReadScope, RecordReader } from '../data.js';
import { cancellable, cancellation, label, limit, snapshot } from './limits.js';

export function requestReader<T>(scope: ReadScope, read: RecordReader<T>, options: ReadOptions) {
  const context = snapshot(scope);
  const capacity = limit(options.limit ?? 64, 1024);
  const signal = options.signal ?? new AbortController().signal;
  const pending = new Map<string, Promise<T>>();
  return (key: string) => {
    try {
      signal.throwIfAborted();
      const hit = pending.get(label(key));
      if (hit) return hit;
      if (pending.size >= capacity) throw new RangeError('Too many pending reads.');
      const task = cancellable(signal, () => read(context, key, signal)).finally(() =>
        pending.delete(key),
      );
      pending.set(key, task);
      return task;
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : cancellation(signal));
    }
  };
}
