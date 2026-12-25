import { spawn } from 'node:child_process';
import { maxFrame } from './gateway-contract.js';
import { OperationError } from './operation-types.js';

export function nativeWorker(executable: string, cwd: string) {
  const child = spawn(executable, [], {
    cwd,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: process.env['SystemRoot'] ? { SystemRoot: process.env['SystemRoot'] } : {},
  });
  let pending: { resolve: (s: string) => void; reject: (e: Error) => void } | undefined;
  let buffer = Buffer.alloc(0),
    closing = false;
  const closed = new Promise<void>((resolve) =>
    child.once('close', () => {
      closing = true;
      pending?.reject(new OperationError(502, 'Gateway worker stopped.'));
      pending = undefined;
      resolve();
    }),
  );
  function stop() {
    if (!closing) {
      closing = true;
      child.kill('SIGKILL');
    }
    return closed;
  }
  function fail() {
    pending?.reject(new OperationError(502, 'Gateway worker failed.'));
    pending = undefined;
    void stop();
  }
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.stdout.on('error', fail);
  child.stdout.on('data', (chunk: Buffer) => {
    if (!pending || buffer.length + chunk.length > maxFrame + 1) {
      fail();
      return;
    }
    buffer = Buffer.concat([buffer, chunk]);
    const end = buffer.indexOf(10);
    if (end < 0) return;
    if (end !== buffer.length - 1) {
      fail();
      return;
    }
    let response: string;
    try {
      response = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        buffer.subarray(0, end),
      );
    } catch {
      fail();
      return;
    }
    buffer = Buffer.alloc(0);
    const call = pending;
    pending = undefined;
    call.resolve(response);
  });
  return {
    closed,
    stop,
    get usable() {
      return !closing;
    },
    async request(line: string, signal: AbortSignal) {
      if (closing || pending) throw new OperationError(503, 'Gateway worker unavailable.');
      signal.throwIfAborted();
      const cancel = () => {
        pending?.reject(new OperationError(504, 'Gateway call stopped.'));
        pending = undefined;
        void stop();
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        return await new Promise<string>((resolve, reject) => {
          pending = { resolve, reject };
          child.stdin.write(line + '\n', (e) => {
            if (e) fail();
          });
        });
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
  };
}
