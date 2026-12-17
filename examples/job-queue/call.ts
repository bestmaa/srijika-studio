import { MessageChannel, type MessagePort } from 'node:worker_threads';
import type { Job } from '@srijika/cli/queue';

export type Command<T> =
  | { op: 'enqueue'; job: Job<T> }
  | { op: 'claim' }
  | { op: 'ack'; token: string }
  | { op: 'retry'; token: string; delay: number }
  | { op: 'status'; id: string };

export async function call<R>(port: MessagePort, command: Command<unknown>): Promise<R> {
  const { port1, port2 } = new MessageChannel();
  const timeout = setTimeout(() => port1.close(), 5000);
  try {
    return await new Promise<R>((resolve, reject) => {
      port1.once('close', () => reject(new Error('Queue connection closed.')));
      port1.once('message', (reply: { ok: boolean; data: R }) =>
        reply.ok ? resolve(reply.data) : reject(new Error('Queue operation failed.')),
      );
      port.postMessage({ command, reply: port2 }, [port2]);
    });
  } finally {
    clearTimeout(timeout);
    port1.close();
    port2.close();
  }
}
