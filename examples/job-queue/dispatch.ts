import type { JobQueue } from '@srijika/cli/queue';
import type { Command } from './call.ts';

export function dispatch<T>(jobs: JobQueue<T>, command: Command<T>): Promise<unknown> {
  switch (command.op) {
    case 'enqueue':
      return jobs.enqueue(command.job);
    case 'claim':
      return jobs.claim();
    case 'ack':
      return jobs.ack(command.token);
    case 'retry':
      return jobs.retry(command.token, command.delay);
    case 'status':
      return jobs.status(command.id);
    default:
      throw new Error('Unknown queue operation.');
  }
}
