import type { BatchOptions, BatchReader, ReadScope } from '../data.js';
import { cancellable, cancellation, label, limit, snapshot } from './limits.js';

interface Waiting<T> {
  task: Promise<T | undefined>;
  resolve(value: T | undefined): void;
  reject(error: Error): void;
}

export function batchReader<T>(scope: ReadScope, load: BatchReader<T>, options: BatchOptions) {
  const context = snapshot(scope);
  const size = limit(options.batchSize, 512);
  const capacity = limit(options.limit ?? 1024, 4096);
  const signal = options.signal ?? new AbortController().signal;
  const pending = new Map<string, Waiting<T>>();
  let running = false;

  async function flush() {
    while (pending.size) {
      const keys: string[] = [];
      for (const key of pending.keys()) {
        keys.push(key);
        if (keys.length === size) break;
      }
      try {
        const rows = await cancellable(signal, () => load(context, Object.freeze(keys), signal));
        signal.throwIfAborted();
        const values = keys.map((key) => rows.get(key));
        keys.forEach((key, index) => pending.get(key)!.resolve(values[index]));
      } catch (error) {
        const failure = error instanceof Error ? error : new Error('Batch read failed.');
        if (signal.aborted) {
          for (const entry of pending.values()) entry.reject(cancellation(signal));
          pending.clear();
          break;
        }
        for (const key of keys) pending.get(key)!.reject(failure);
      }
      for (const key of keys) pending.delete(key);
    }
    running = false;
  }

  return (key: string) => {
    try {
      signal.throwIfAborted();
      const previous = pending.get(label(key));
      if (previous) return previous.task;
      if (pending.size >= capacity) throw new RangeError('Too many pending reads.');
      let resolve!: Waiting<T>['resolve'];
      let reject!: Waiting<T>['reject'];
      const task = new Promise<T | undefined>((done, fail) => {
        resolve = done;
        reject = fail;
      });
      pending.set(key, { task, resolve, reject });
      if (!running) {
        running = true;
        queueMicrotask(() => {
          void flush();
        });
      }
      return task;
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : cancellation(signal));
    }
  };
}
