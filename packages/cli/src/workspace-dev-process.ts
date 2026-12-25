import { spawn, type ChildProcess } from 'node:child_process';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export interface DevelopmentStep {
  id: string;
  root: string;
  argv: string[];
  readyPort?: number;
  timeoutMs?: number;
}

interface Result {
  status: 'failed' | 'stopped' | 'exited';
  app?: string;
  message: string;
  code: number;
}

function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    function settle(up: boolean) {
      socket.destroy();
      resolve(up);
    }
    socket.setTimeout(150);
    socket.once('connect', () => settle(true));
    socket.once('timeout', () => settle(false));
    socket.once('error', () => settle(false));
  });
}

async function waitForPort(step: DevelopmentStep, signal: AbortSignal) {
  if (!step.readyPort) return;
  const end = performance.now() + step.timeoutMs!;
  while (!signal.aborted && performance.now() < end) {
    if (await listening(step.readyPort)) return;
    await sleep(50);
  }
  if (!signal.aborted) throw new Error('Loopback readiness timed out.');
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return false;
    throw error;
  }
}

async function terminate(child: ChildProcess) {
  const pid = child.pid;
  if (!pid || pid < 2) return;
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const tool = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    const stopped = await new Promise<boolean>((resolve) => {
      const kill = spawn(tool, ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 3000,
      });
      kill.once('error', () => resolve(false));
      kill.once('close', (code) => resolve(code === 0));
    });
    if (!stopped && child.exitCode === null && child.signalCode === null) {
      child.kill();
      throw new Error('Could not stop the process tree.');
    }
    return;
  }
  if (!signalGroup(pid, 'SIGTERM')) return;
  const deadline = performance.now() + 1500;
  while (performance.now() < deadline) {
    if (!signalGroup(pid, 0)) return;
    await sleep(30);
  }
  signalGroup(pid, 'SIGKILL');
}

export async function startDevelopment(
  steps: DevelopmentStep[],
  directory: (step: DevelopmentStep, startedRoots: readonly string[]) => Promise<string>,
) {
  const running: ChildProcess[] = [];
  const startedRoots: string[] = [];
  const controller = new AbortController();
  const { signal } = controller;
  let finish!: (result: Result) => void;
  const stopped = new Promise<Result>((resolve) => {
    finish = (result) => {
      if (signal.aborted) return;
      controller.abort();
      resolve(result);
    };
  });
  const interrupt = () => finish({ status: 'stopped', message: 'Interrupted.', code: 130 });
  const shutdown = () =>
    finish({ status: 'stopped', message: 'Termination requested.', code: 143 });
  const hangup = () => finish({ status: 'stopped', message: 'Terminal closed.', code: 129 });
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', hangup);
  let result: Result;
  let active: DevelopmentStep | undefined;
  let cleanupFailed: boolean;
  let ready = 0;
  try {
    for (const step of steps) {
      active = step;
      if (signal.aborted) break;
      const cwd = await directory(step, startedRoots);
      if (signal.aborted) break;
      if (step.readyPort && (await listening(step.readyPort)))
        throw new Error('Loopback readiness port is already in use.');
      if (signal.aborted) break;
      const [program, ...args] = step.argv;
      const child = spawn(program === 'node' ? process.execPath : program!, args, {
        cwd,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', 2, 2],
        shell: false,
      });
      running.push(child);
      child.once('exit', (code, reason) => {
        const passed = code === 0 && ready === steps.length;
        finish({
          status: passed ? 'exited' : 'failed',
          app: step.id,
          message: reason ? 'Process ended by ' + reason : 'Process exited with code ' + code + '.',
          code: passed ? 0 : 1,
        });
      });
      const launched = new Promise<void>((resolve) => {
        child.once('error', () => {
          finish({
            status: 'failed',
            app: step.id,
            message: 'Could not run the development command.',
            code: 1,
          });
          resolve();
        });
        child.once('spawn', () => resolve());
      });
      await launched;
      if (signal.aborted) break;
      startedRoots.push(step.root);
      await waitForPort(step, signal);
      if (signal.aborted) break;
      ready++;
    }
    result = await stopped;
  } catch (error) {
    const message =
      error instanceof Error &&
      /^(Loopback readiness |Development (?:configuration|inputs) changed)/.test(error.message)
        ? error.message
        : 'Failed to start a development command.';
    finish({ status: 'failed', ...(active && { app: active.id }), message, code: 1 });
    result = await stopped;
  } finally {
    const cleanup = await Promise.allSettled(running.reverse().map(terminate));
    cleanupFailed = cleanup.some((child) => child.status === 'rejected');
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', shutdown);
    process.off('SIGHUP', hangup);
  }
  if (cleanupFailed)
    return {
      ...result,
      status: 'failed',
      message: 'Check the remaining development processes.',
      code: 1,
    };
  return result;
}
