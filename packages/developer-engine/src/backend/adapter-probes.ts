import { randomInt, randomUUID } from 'node:crypto';

interface KeyValueProbe {
  write(key: string, value: string, signal: AbortSignal): Promise<void>;
  read(key: string, signal: AbortSignal): Promise<string | null>;
  remove(key: string, signal: AbortSignal): Promise<void>;
}

interface QueueProbe {
  send(key: string, value: string, signal: AbortSignal): Promise<void>;
  receive(key: string, signal: AbortSignal): Promise<string | null>;
}

export interface AdapterProbes {
  storage?: KeyValueProbe;
  cache?: KeyValueProbe;
  queues?: QueueProbe;
  gateways?: {
    invoke(input: { id: number }, signal: AbortSignal): Promise<{ id: number }>;
  };
}

async function call<T>(signal: AbortSignal, work: () => Promise<T>) {
  signal.throwIfAborted();
  const pending = work();
  if (typeof pending?.then !== 'function') throw new Error('Expected a promise.');
  const result = await pending;
  signal.throwIfAborted();
  return result;
}

// A cancelled write may already have reached the provider.
function cleanupSignal(signal: AbortSignal) {
  return signal.aborted ? AbortSignal.timeout(1000) : signal;
}

async function checkStore(store: KeyValueProbe, signal: AbortSignal) {
  const key = randomUUID();
  const read = (name: string) => call(signal, () => store.read(name, signal));
  if ((await read(key)) !== null) throw new Error('Expected an unused key.');
  try {
    for (const value of [randomUUID(), randomUUID()]) {
      await call(signal, () => store.write(key, value, signal));
      if ((await read(key)) !== value) throw new Error('Expected the latest value.');
    }
    if ((await read(randomUUID())) !== null) throw new Error('Expected separate keys.');
  } finally {
    const cleanup = cleanupSignal(signal);
    await call(cleanup, () => store.remove(key, cleanup));
  }
  if ((await read(key)) !== null) throw new Error('Expected a removed key.');
}

async function checkQueue(queue: QueueProbe, signal: AbortSignal) {
  const key = randomUUID();
  const value = randomUUID();
  const receive = (name: string) => call(signal, () => queue.receive(name, signal));
  let consumed = false;
  try {
    await call(signal, () => queue.send(key, value, signal));
    if ((await receive(randomUUID())) !== null) throw new Error('Expected separate queues.');
    if ((await receive(key)) !== value) throw new Error('Expected the sent message.');
    consumed = true;
    if ((await receive(key)) !== null) throw new Error('Expected an empty queue.');
  } finally {
    if (!consumed) {
      const cleanup = cleanupSignal(signal);
      await call(cleanup, () => queue.receive(key, cleanup));
    }
  }
}

export async function checkAdapterProbe(
  name: keyof AdapterProbes,
  probes: AdapterProbes,
  signal: AbortSignal,
): Promise<void> {
  try {
    signal.throwIfAborted();
    if (name === 'storage' || name === 'cache') {
      const store = probes[name];
      if (
        typeof store?.read !== 'function' ||
        typeof store.write !== 'function' ||
        typeof store.remove !== 'function'
      )
        throw new Error('Missing key-value probe.');
      await checkStore(store, signal);
    } else if (name === 'queues') {
      const queue = probes.queues;
      if (typeof queue?.send !== 'function' || typeof queue.receive !== 'function')
        throw new Error('Missing queue probe.');
      await checkQueue(queue, signal);
    } else if (name === 'gateways') {
      const gateway = probes.gateways;
      if (!gateway) throw new Error('Missing gateway probe.');
      const id = randomInt(1, 2 ** 31);
      const output = await call(signal, () => gateway.invoke({ id }, signal));
      if (output?.id !== id) throw new Error('Unexpected gateway response.');
    } else throw new Error('Unknown probe.');
  } catch {
    if (signal.aborted) throw new DOMException('Adapter probe cancelled.', 'AbortError');
    throw new Error('Adapter capability probe failed.');
  }
}
