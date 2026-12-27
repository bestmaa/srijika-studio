import type { ReadTask, ScheduleOptions } from '../data.js';
import { cancellable, label, limit } from './limits.js';

function graph<T>(input: readonly ReadTask<T>[]) {
  if (input.length > 256) throw new RangeError('Too many scheduled reads.');
  const indexes = new Map<string, number>();
  const nodes = input.map(({ id, after = [], read }, index) => {
    if (indexes.has(label(id)) || typeof read !== 'function')
      throw new TypeError('Invalid or duplicate read.');
    if (after.length > input.length || new Set(after).size !== after.length)
      throw new TypeError('Invalid read dependencies.');
    indexes.set(id, index);
    return { id, read, after: [...after], next: [] as number[] };
  });
  const ready: number[] = [];
  const counts = nodes.map(({ after }, index) => {
    for (const key of after) {
      const dependency = indexes.get(key);
      if (dependency === undefined) throw new TypeError('Missing read dependency.');
      nodes[dependency]!.next.push(index);
    }
    if (!after.length) ready.push(index);
    return after.length;
  });
  const remaining = [...counts];
  const order = [...ready];
  for (const index of order) {
    for (const next of nodes[index]!.next) if (--remaining[next]! === 0) order.push(next);
  }
  if (order.length !== nodes.length) throw new TypeError('Cyclic read dependencies.');
  return { nodes, indexes, counts, ready };
}

export async function schedule<T>(input: readonly ReadTask<T>[], options: ScheduleOptions) {
  const concurrency = limit(options.concurrency, 64);
  const { nodes, indexes, counts, ready } = graph(input);
  const controller = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([controller.signal, options.signal])
    : controller.signal;
  return cancellable(
    signal,
    () =>
      new Promise<T[]>((resolve, reject) => {
        const results: T[] = [];
        let active = 0;
        let scheduled = false;
        function start() {
          scheduled = false;
          while (!signal.aborted && ready.length && active < concurrency) {
            const index = ready.shift()!;
            const node = nodes[index]!;
            const dependencies = new Map(
              node.after.map((key) => [key, results[indexes.get(key)!]!]),
            );
            active++;
            void Promise.resolve()
              .then(() => {
                signal.throwIfAborted();
                return node.read(signal, dependencies);
              })
              .then((value) => {
                if (signal.aborted) return;
                results[index] = value;
                for (const next of node.next) if (--counts[next]! === 0) ready.push(next);
                active--;
                if (!ready.length) {
                  if (!active) resolve(results);
                } else if (!scheduled) {
                  // Let all failures from this turn cancel the graph before reusing slots.
                  scheduled = true;
                  setImmediate(start);
                }
              })
              .catch((error: unknown) => {
                if (signal.aborted) return;
                const failure =
                  error instanceof Error ? error : new Error('Scheduled read failed.');
                reject(failure);
                controller.abort(failure);
              });
          }
        }
        if (nodes.length) start();
        else resolve(results);
      }),
  );
}
