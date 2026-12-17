import { dispatch } from './dispatch.ts';
import type { MessagePort } from 'node:worker_threads';
import type { JobQueue } from '@srijika/cli/queue';
import type { Command } from './call.ts';

export function serve<T>(channel: MessagePort, jobs: JobQueue<T>) {
  type Request = { command: Command<T>; reply: MessagePort };
  channel.on('message', ({ command, reply }: Request) => {
    void Promise.resolve()
      .then(() => dispatch(jobs, command))
      .then(
        (data) => reply.postMessage({ ok: true, data }),
        () => reply.postMessage({ ok: false }),
      )
      .finally(() => reply.close());
  });
  return () => channel.close();
}
