import type { ServerResponse } from 'node:http';

export async function toNode(res: ServerResponse, response: Response, signal: AbortSignal) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie') res.setHeader(key, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('set-cookie', cookies);
  const output = new WritableStream<Uint8Array>({
    write: (chunk) =>
      new Promise<void>((resolve, reject) => {
        res.write(chunk, (error) => (error ? reject(error) : resolve()));
      }),
  });
  await response.body?.pipeTo(output, { signal });
  res.end();
}
