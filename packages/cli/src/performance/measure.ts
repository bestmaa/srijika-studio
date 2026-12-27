import { ensure, label, type Sample, type Trace } from './schema.js';

async function measure(url: URL, phase: Sample['phase'], operation: string): Promise<Sample> {
  const start = performance.now();
  const response = await fetch(url, {
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.timeout(5000),
  });
  let bytes = 0;
  const reader = response.body?.getReader();
  if (reader) {
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        ensure(bytes <= 4 * 1024 * 1024, 'response size (4 MiB limit)');
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }
  return {
    operation,
    phase,
    failed: !response.ok,
    bytes,
    durationMs: Math.round((performance.now() - start) * 100) / 100,
  };
}

export async function capture(
  address: string,
  runs: string,
  operation = 'local.get',
): Promise<Trace> {
  ensure(label(operation), 'operation label');
  ensure(
    /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}(?:\/[a-zA-Z0-9/_-]*)?$/.test(address),
    'loopback URL',
  );
  ensure(/^(?:[1-9]|[1-4]\d|50)$/.test(runs), 'run count (1–50)');
  const samples: Sample[] = [];
  const url = new URL(address);
  const deadline = performance.now() + 60000;
  for (let i = 0; i < Number(runs); i++) {
    ensure(performance.now() < deadline, 'capture time (one minute)');
    samples.push(await measure(url, i === 0 ? 'cold' : 'warm', operation));
  }
  return { version: 1, target: 'custom', samples };
}
