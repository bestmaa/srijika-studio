import type { IncomingMessage } from 'node:http';

const limit = 1024 * 1024;
function oversized() {
  return Response.json(
    { error: 'Request too large.' },
    { status: 413, headers: { connection: 'close', 'cache-control': 'private, no-store' } },
  );
}

export async function readBody(message: IncomingMessage, headers: Headers) {
  const length = Number(
    headers.get('content-length') ?? (headers.has('transfer-encoding') ? limit : 0),
  );
  if (length > limit) return oversized();
  const bytes = new Uint8Array(length);
  let size = 0;
  for await (const chunk of message.iterator({ destroyOnReturn: false })) {
    if (!(chunk instanceof Uint8Array) || size + chunk.length > length) return oversized();
    bytes.set(chunk, size);
    size += chunk.length;
  }
  return size ? bytes.subarray(0, size) : null;
}
