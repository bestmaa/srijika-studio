import type { MessagePort } from 'node:worker_threads';
import type { JobQueue } from '@srijika/cli/queue';
import { call, type Command } from './call.ts';

// One endpoint per trusted client. The service owns the durable queue.
export function port<T>(channel: MessagePort): JobQueue<T> {
  let closed = false;
  function send<R>(command: Command<T>): Promise<R> {
    if (closed) return Promise.reject(new Error('Queue client closed.'));
    return call<R>(channel, command);
  }
  return {
    enqueue: (job) => send({ op: 'enqueue', job }),
    claim: () => send({ op: 'claim' }),
    ack: (token) => send({ op: 'ack', token }),
    retry: (token, delay) => send({ op: 'retry', token, delay }),
    status: (id) => send({ op: 'status', id }),
    close() {
      closed = true;
      channel.close();
      return Promise.resolve();
    },
  };
}
