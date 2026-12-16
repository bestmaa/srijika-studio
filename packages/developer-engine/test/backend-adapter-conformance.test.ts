import { expect, it, vi } from 'vitest';
import {
  createExampleSubject,
  runAdapterConformance,
  type AdapterSubject,
  type ConformanceReport,
} from '../src/backend/adapter-test.js';

function status(result: ConformanceReport, id: string) {
  return result.cases.find((c) => c.id === id)?.status;
}

it('checks an isolated versioned fixture and exercises the advertised session and gateway behavior', async () => {
  const subject = createExampleSubject();
  const result = await runAdapterConformance(
    {
      ...subject,
      adapter: { ...subject.adapter, capabilities: ['sessions', 'gateways'] },
      probes: { gateways: { invoke: ({ id }) => Promise.resolve({ id }) } },
    },
    { required: ['sessions'] },
  );
  expect(result).toMatchObject({ contractVersion: 1, ok: true });
  expect(result.cases.filter((c) => c.status === 'passed').map((c) => c.id)).toEqual([
    'startup',
    'routing',
    'authentication',
    'projection',
    'denied-operation',
    'rollback',
    'timeout',
    'sessions',
    'gateways',
    'shutdown',
  ]);
  expect(status(result, 'queues')).toBe('unsupported');
});

it('fails an omitted required capability before startup and checks capabilities the host claims', async () => {
  const subject = createExampleSubject();
  const start = vi.spyOn(subject.adapter, 'start');
  const required = await runAdapterConformance(subject, { required: ['storage'] });
  expect(start).not.toHaveBeenCalled();
  expect(status(required, 'storage')).toBe('failed');
  expect(required.ok).toBe(false);
  const claimed = await runAdapterConformance({
    ...subject,
    adapter: { ...subject.adapter, capabilities: ['storage'] },
  });
  expect(status(claimed, 'storage')).toBe('failed');
  expect(claimed.ok).toBe(false);
});

it('detects an adapter skipping the actual denial even if it invents the expected status', async () => {
  const subject = createExampleSubject();
  const result = await runAdapterConformance({
    adapter: subject.adapter,
    request(request) {
      if (request.method === 'POST' && !request.headers.has('authorization'))
        return Promise.resolve(Response.json({ error: 'Forbidden' }, { status: 403 }));
      return subject.request(request);
    },
  });
  expect(status(result, 'authentication')).toBe('passed');
  expect(status(result, 'projection')).toBe('passed');
  expect(status(result, 'denied-operation')).toBe('failed');
  expect(result.ok).toBe(false);
});

it('reports leaked fields without retaining the host response or exception text', async () => {
  const subject = createExampleSubject();
  const result = await runAdapterConformance({
    adapter: {
      ...subject.adapter,
      close() {
        return Promise.reject(new Error('private detail'));
      },
    },
    async request(request) {
      const response = await subject.request(request);
      if (response.status !== 201) return response;
      const body = (await response.json()) as { data: Record<string, unknown> };
      body.data['private'] = 'hidden value';
      return Response.json(body, { status: 201 });
    },
  });
  expect(status(result, 'projection')).toBe('failed');
  expect(status(result, 'shutdown')).toBe('failed');
  expect(JSON.stringify(result)).not.toMatch(/private detail|hidden value|Bearer/);
});

it('bounds a hanging provider and still shuts down the host', async () => {
  const subject = createExampleSubject();
  let cancelled = false;
  const result = await runAdapterConformance(
    {
      ...subject,
      adapter: { ...subject.adapter, capabilities: ['gateways'] },
      probes: {
        gateways: {
          invoke: (_input, signal) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener(
                'abort',
                () => {
                  cancelled = true;
                  reject(new Error('private'));
                },
                { once: true },
              );
            }),
        },
      },
    },
    { timeoutMs: 500 },
  );
  expect(cancelled).toBe(true);
  expect(result.cases).toContainEqual({
    id: 'gateways',
    status: 'failed',
    message: 'Check timed out.',
  });
  expect(status(result, 'shutdown')).toBe('passed');
});

it('reports a failure for a request path that loses the cancellation signal', async () => {
  const subject = createExampleSubject();
  const result = await runAdapterConformance(
    {
      adapter: subject.adapter,
      request(request) {
        if (request.method === 'GET')
          return subject.request(new Request(request, { signal: new AbortController().signal }));
        return subject.request(request);
      },
    },
    { timeoutMs: 500 },
  );
  expect(status(result, 'timeout')).toBe('failed');
  expect(status(result, 'shutdown')).toBe('passed');
});

it('fails incompatible versions without calling startup and rejects invalid timeout options', async () => {
  const subject = createExampleSubject();
  const invalid = {
    ...subject,
    adapter: { ...subject.adapter, version: 2 },
  } as unknown as AdapterSubject;
  const result = await runAdapterConformance(invalid);
  expect(result.ok).toBe(false);
  expect(status(result, 'startup')).toBe('failed');
  await expect(runAdapterConformance(subject, { timeoutMs: 0 })).rejects.toThrow('timeoutMs');
});
