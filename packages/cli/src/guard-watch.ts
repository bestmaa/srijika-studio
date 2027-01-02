import { watch } from 'node:fs';
import { sep } from 'node:path';
import {
  guardFeedback,
  guardRevisionExcludesPath,
  SrijikaProjectFileSystem,
  type GuardOptions,
} from '@srijika/developer-engine';

/** Stream one bounded result per settled edit batch. No project scripts are run. */
export async function watchGuard(
  root: string,
  options: Pick<GuardOptions, 'strict' | 'owner'>,
  signal: AbortSignal,
  emit: (value: object) => void,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  if (signal.aborted) return;
  const pending = new Set<string>();
  let full = true;
  let last = '';
  let busy = false;
  let dirty = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<void>((resolve, reject) => {
    const watcher = watch(fs.root, { recursive: true }, (_, file) => {
      const path = file?.split(sep).join('/');
      if (path && guardRevisionExcludesPath(path)) return;
      if (!path || pending.size >= 64) full = true;
      else if (!full) pending.add(path);
      dirty = true;
      schedule();
    });
    function schedule() {
      if (busy || timer || signal.aborted) return;
      timer = setTimeout(() => {
        timer = undefined;
        void report();
      }, 220);
    }
    function stop() {
      watcher.close();
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      resolve();
    }
    signal.addEventListener('abort', stop, { once: true });
    watcher.on('error', () => {
      reject(new Error('Guard watcher failed. Run guard check instead.'));
      stop();
    });
    async function report() {
      busy = true;
      const changed = full ? [] : [...pending].sort();
      dirty = false;
      full = false;
      pending.clear();
      let value: object;
      try {
        value = await guardFeedback(root, { ...options, changed });
      } catch {
        value = {
          allowed: false,
          error: 'Cannot check saved changes. Review policy, excluded paths and project inputs.',
        };
      }
      if (!signal.aborted && JSON.stringify(value) !== last) {
        last = JSON.stringify(value);
        emit(value);
      }
      busy = false;
      if (dirty) schedule();
    }
    void report();
  });
}
