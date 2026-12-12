import type { PublicContract } from './public-contract.js';

export function reactHooks(contract: PublicContract) {
  const entries = Object.entries(contract.resources).map(([name, spec]) => {
    const resource = JSON.stringify(name);
    const methods = Object.keys(spec.operations).map((op) => {
      const key = JSON.stringify(op);
      const hook = JSON.stringify('use' + op.charAt(0).toUpperCase() + op.slice(1));
      const params = resource + ', ' + key;
      const input = 'Input<' + params + '>';
      const output = 'Result<' + params + '>';
      const invoke = 'client[' + resource + '][' + key + ']';
      if (op === 'list' || op === 'read')
        return (
          hook +
          ': (args: Omit<' +
          input +
          ', "signal">' +
          (op === 'list' ? ' = {}' : '') +
          ') => useRead<' +
          output +
          '>(' +
          resource +
          ', args, (data,signal) => ' +
          invoke +
          '({ ...data as ' +
          input +
          ', signal }))'
        );
      return (
        hook + ': () => useChange<' + input + ', ' + output + '>(' + resource + ', ' + invoke + ')'
      );
    });
    return resource + ': {\n      ' + methods.join(',\n      ') + '\n    }';
  });
  return template.replace('/* resources */', () => entries.join(',\n    '));
}

const template = String.raw`import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Client, Input, Result } from './client.js';

export interface QueryState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  refresh: () => void;
}

export function createHooks(client: Client) {
  const listeners = new Set<() => void>();
  const version = new Map<string, number>();
  function refresh(resource: string) {
    version.set(resource, (version.get(resource) ?? 0) + 1);
    for (const notify of listeners) notify();
  }
  function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }
  function useRead<T>(resource: string, args: object,
    read: (value: unknown, signal: AbortSignal) => Promise<T>): QueryState<T> {
    const revision = useSyncExternalStore(subscribe, () => version.get(resource) ?? 0, () => 0);
    const key = JSON.stringify(args);
    const [state, set] = useState<{ key: string; data?: T; error?: unknown; loading: boolean }>({key, loading:true});
    useEffect(() => {
      const controller = new AbortController();
      const signal = controller.signal;
      set({ key, loading: true });
      void read(JSON.parse(key), signal).then(
        data => { if (!signal.aborted) set({key, data, loading:false}); },
        error => { if (!signal.aborted) set({key, error, loading:false}); }
      );
      return () => controller.abort();
    }, [resource, key, revision]);
    return {
      data: state.key === key ? state.data : undefined,
      error: state.key === key ? state.error : undefined,
      loading: state.key !== key || state.loading,
      refresh: useCallback(() => refresh(resource), [resource])
    };
  }
  function useChange<A extends { signal?: AbortSignal }, T>(resource: string, change: (input: A) => Promise<T>) {
    const pending = useRef(new Set<AbortController>());
    const [count, setCount] = useState(0);
    const [error, setError] = useState<unknown>();
    const cancel = useCallback(() => {
      for (const controller of pending.current) controller.abort();
    }, []);
    useEffect(() => cancel, [cancel]);
    const run = useCallback(async (input: A): Promise<T> => {
      const controller = new AbortController();
      const signal = input.signal ? AbortSignal.any([controller.signal, input.signal]) : controller.signal;
      pending.current.add(controller);
      setCount(pending.current.size);
      setError(undefined);
      try {
        const result = await change({ ...input, signal });
        refresh(resource);
        return result;
      } catch (reason) {
        if (!signal.aborted) setError(reason);
        throw reason;
      } finally {
        pending.current.delete(controller);
        setCount(pending.current.size);
      }
    }, [resource, change]);
    return { run, cancel, error, loading: count > 0 };
  }
  return {
    /* resources */
  };
}
`;
