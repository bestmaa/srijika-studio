import { expect, it, vi } from 'vitest';
import { checkAdapterProbe, type AdapterProbes } from '../src/backend/adapter-probes.js';

const capabilities = ['storage', 'cache', 'queues', 'gateways'] as const;
const failure = 'Adapter capability probe failed.';
const cancel = { name: 'AbortError', message: 'Adapter probe cancelled.' };
const signal = new AbortController().signal;

function store() {
  const values = new Map<string, string>();
  const probe = {
    write: vi.fn((key: string, value: string, cancellation: AbortSignal) => {
      cancellation.throwIfAborted();
      values.set(key, value);
      return Promise.resolve();
    }),
    read: vi.fn((key: string, cancellation: AbortSignal) => {
      cancellation.throwIfAborted();
      return Promise.resolve(values.get(key) ?? null);
    }),
    remove: vi.fn((key: string, cancellation: AbortSignal) => {
      cancellation.throwIfAborted();
      values.delete(key);
      return Promise.resolve();
    }),
  };
  return { probe, values };
}

function queue() {
  const messages = new Map<string, string>();
  const probe = {
    send: vi.fn((key: string, value: string, cancellation: AbortSignal) => {
      cancellation.throwIfAborted();
      messages.set(key, value);
      return Promise.resolve();
    }),
    receive: vi.fn((key: string, cancellation: AbortSignal) => {
      cancellation.throwIfAborted();
      const message = messages.get(key) ?? null;
      messages.delete(key);
      return Promise.resolve(message);
    }),
  };
  return { probe, messages };
}

it('isolates disposable keys across concurrent probes and forwards cancellation signals', async () => {
  const { probe, values } = store();
  const { probe: queues, messages } = queue();
  const invoke = vi.fn((input: { id: number }, cancellation: AbortSignal) => {
    cancellation.throwIfAborted();
    return Promise.resolve({ id: input.id });
  });
  const probes = { storage: probe, cache: probe, queues, gateways: { invoke } };
  await Promise.all(
    [...capabilities, ...capabilities].map((name) => checkAdapterProbe(name, probes, signal)),
  );
  expect(values.size).toBe(0);
  expect(messages.size).toBe(0);
  const keys = [...probe.remove.mock.calls, ...queues.send.mock.calls].map(([key]) => key);
  expect(new Set(keys).size).toBe(6);
  for (const method of [
    probe.write,
    probe.read,
    probe.remove,
    queues.send,
    queues.receive,
    invoke,
  ]) {
    expect(method).toHaveBeenCalled();
    expect(method.mock.calls.every((args) => args.at(-1) === signal)).toBe(true);
  }
});

it.each(capabilities)('rejects a missing %s implementation', async (name) => {
  await expect(checkAdapterProbe(name, {}, signal)).rejects.toThrow(failure);
});

it('validates required methods before leaving a value or message without cleanup', async () => {
  const write = vi.fn();
  const send = vi.fn();
  const incomplete = {
    storage: { read: () => Promise.resolve(null), write },
    queues: { send },
  } as unknown as AdapterProbes;
  await expect(checkAdapterProbe('storage', incomplete, signal)).rejects.toThrow(failure);
  await expect(checkAdapterProbe('queues', incomplete, signal)).rejects.toThrow(failure);
  expect(write).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it.each(['storage', 'cache'] as const)(
  'checks overwrite, removal and key isolation for %s',
  async (name) => {
    const { probe, values } = store();
    probe.write.mockImplementation((key, value) => {
      if (!values.has(key)) values.set(key, value);
      return Promise.resolve();
    });
    await expect(checkAdapterProbe(name, { [name]: probe }, signal)).rejects.toThrow(failure);
    expect(values.size).toBe(0);
    const stale = store();
    stale.probe.remove.mockResolvedValue(undefined);
    await expect(checkAdapterProbe(name, { [name]: stale.probe }, signal)).rejects.toThrow(failure);
    const global = store();
    global.probe.read.mockImplementation(() =>
      Promise.resolve(global.values.values().next().value ?? null),
    );
    await expect(checkAdapterProbe(name, { [name]: global.probe }, signal)).rejects.toThrow(
      failure,
    );
    expect(global.values.size).toBe(0);
  },
);

it('rejects messages delivered to the wrong queue or returned again after receipt', async () => {
  const repeated = queue();
  repeated.probe.receive.mockImplementation((key) =>
    Promise.resolve(repeated.messages.get(key) ?? null),
  );
  await expect(checkAdapterProbe('queues', { queues: repeated.probe }, signal)).rejects.toThrow(
    failure,
  );
  const mixed = queue();
  mixed.probe.receive.mockImplementation(() =>
    Promise.resolve(mixed.messages.values().next().value ?? null),
  );
  await expect(checkAdapterProbe('queues', { queues: mixed.probe }, signal)).rejects.toThrow(
    failure,
  );
});

it('compares the original gateway request id and sanitizes provider exceptions', async () => {
  const changed = {
    invoke: (input: { id: number }) => {
      input.id = 0;
      return Promise.resolve(input);
    },
  };
  await expect(checkAdapterProbe('gateways', { gateways: changed }, signal)).rejects.toThrow(
    failure,
  );
  const broken = { invoke: () => Promise.reject(new Error('Provider detail.')) };
  await expect(checkAdapterProbe('gateways', { gateways: broken }, signal)).rejects.toMatchObject({
    message: failure,
  });
});

it('removes a partially written value and drains a sent message after cancellation', async () => {
  const controller = new AbortController();
  const { probe, values } = store();
  probe.write.mockImplementation((key, value) => {
    values.set(key, value);
    controller.abort(new Error('Private cancellation reason.'));
    return Promise.resolve();
  });
  await expect(
    checkAdapterProbe('storage', { storage: probe }, controller.signal),
  ).rejects.toMatchObject(cancel);
  expect(values.size).toBe(0);
  expect(probe.remove.mock.calls[0]?.[1].aborted).toBe(false);
  const { probe: queues, messages } = queue();
  const second = new AbortController();
  queues.send.mockImplementation((key, value) => {
    messages.set(key, value);
    second.abort();
    return Promise.reject(new Error('Provider detail.'));
  });
  await expect(checkAdapterProbe('queues', { queues }, second.signal)).rejects.toMatchObject(
    cancel,
  );
  expect(messages.size).toBe(0);
  expect(queues.receive.mock.calls[0]?.[1].aborted).toBe(false);
  const invoke = vi.fn();
  await expect(
    checkAdapterProbe('gateways', { gateways: { invoke } }, second.signal),
  ).rejects.toMatchObject(cancel);
  expect(invoke).not.toHaveBeenCalled();
});
