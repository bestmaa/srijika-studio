import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import { cacheDirectory } from './impact-cache-storage.js';
import { digest } from './impact.js';
import type { LiveReply } from './live-query.js';
import type { LiveQuery } from './live-input.js';

export const channelKey = (root: string) => digest('srijika-live-v1:' + root);
export const recordName = (root: string) => 'live-' + channelKey(root) + '.json';
export function socketName(nonce: string) {
  const id = 'srijika-' + digest(nonce).slice(0, 32);
  return process.platform === 'win32' ? '\\\\.\\pipe\\' + id : join('/tmp', id, 'stream');
}

export function readFrame(socket: Socket, max: number) {
  return new Promise<unknown>((resolve, reject) => {
    let bytes = 0;
    const parts: Buffer[] = [];
    const fail = () => reject(new Error('Incomplete inspection response.'));
    socket.once('error', reject);
    socket.once('close', fail);
    socket.once('end', fail);
    socket.setTimeout(15000, () => socket.destroy(new Error('Inspection timed out.')));
    function receive(part: Buffer) {
      bytes += part.length;
      if (bytes > max) {
        socket.destroy();
        fail();
        return;
      }
      parts.push(part);
      const end = part.indexOf(10);
      if (end === -1) return;
      socket.off('data', receive);
      socket.pause();
      try {
        if (end !== part.length - 1) throw new Error('Expected one message.');
        resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));
      } catch {
        fail();
      }
    }
    socket.on('data', receive);
  });
}

export function unavailable(error: unknown) {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ECONNREFUSED')
  );
}

export async function requestLive(root: string, query: LiveQuery | 'stop') {
  const { fs } = await cacheDirectory(false);
  const name = recordName(root);
  const key = (await fs.readText(name, 128)).source;
  if (!/^[a-f0-9]{64}$/u.test(key)) throw new Error('Invalid live session file.');
  const socket = connect(socketName(key));
  try {
    const result = readFrame(socket, 100 * 1024);
    socket.once('connect', () => socket.write(JSON.stringify({ key, query }) + '\n'));
    const reply = (await result) as { error?: string; page?: LiveReply; stopped?: true };
    if (reply.error) throw new Error(reply.error);
    if (query === 'stop' && reply.stopped === true) return;
    if (reply.page && typeof reply.page === 'object' && query !== 'stop') return reply.page;
    throw new Error('Invalid inspection response.');
  } finally {
    socket.destroy();
  }
}
