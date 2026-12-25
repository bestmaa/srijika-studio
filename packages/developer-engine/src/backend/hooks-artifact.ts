import type { PublicContract } from './public-contract.js';

export function reactHooks(contract: PublicContract) {
  let reads = false;
  let changes = false;
  const entries = Object.entries(contract.resources).map(([name, spec]) => {
    const resource = JSON.stringify(name);
    const methods = Object.keys(spec.operations).map((op) => {
      const key = JSON.stringify(op);
      const hook = JSON.stringify('use' + op.charAt(0).toUpperCase() + op.slice(1));
      const params = resource + ', ' + key;
      const input = 'Input<' + params + '>';
      const output = 'Result<' + params + '>';
      const invoke = 'client[' + resource + '][' + key + ']';
      if (op === 'list' || op === 'read') {
        reads = true;
        return (
          hook +
          ': (args: Omit<' +
          input +
          ', "signal">' +
          (op === 'list' ? ' = {}' : '') +
          ') => useRead<' +
          output +
          '>(' +
          params +
          ', args, (data,signal) => ' +
          invoke +
          '({ ...data as ' +
          input +
          ', signal }))'
        );
      }
      changes = true;
      return (
        hook + ': () => useChange<' + input + ', ' + output + '>(' + params + ', ' + invoke + ')'
      );
    });
    return resource + ': {\n      ' + methods.join(',\n      ') + '\n    }';
  });
  const active = reads || changes;
  const imports = active
    ? 'import { useCallback, useEffect, useMemo, useState' +
      (reads ? ', useSyncExternalStore' : '') +
      " } from 'react';\n"
    : '';
  const options = active
    ? 'client: Client, {sessionKey}: {sessionKey?: string} = {}'
    : '_client: Client, _options?: {sessionKey?: string}';
  return (
    imports +
    'import type { Client' +
    (active ? ', Input, Result' : '') +
    " } from './client.js';\n" +
    queryState +
    'export function createHooks(' +
    options +
    ') {\n' +
    (reads ? readHooks : '') +
    (changes ? changeHooks.replace('/* invalidate */', reads ? 'refresh(resource);' : '') : '') +
    '  return {\n    ' +
    entries.join(',\n    ') +
    '\n  };\n}\n'
  );
}

const queryState = String.raw`
export interface QueryState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  refresh: () => void;
}

`;

const readHooks = String.raw`  const listeners = new Set<() => void>();
  const version = new Map<string, number>();
  function refresh(resource: string) {
    version.set(resource, (version.get(resource) ?? 0) + 1);
    for (const notify of listeners) notify();
  }
  function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }
  function useRead<T>(resource: string, operation: string, args: object,
    read: (value: unknown, signal: AbortSignal) => Promise<T>): QueryState<T> {
    const revision = useSyncExternalStore(subscribe, () => version.get(resource) ?? 0, () => 0);
    const key = JSON.stringify(args);
    const scope = useMemo(() => ({}), [client, sessionKey, resource, operation, key]);
    const [state, set] = useState<{ scope: object; data?: T; error?: unknown; loading: boolean }>({scope, loading:true});
    useEffect(() => {
      const controller = new AbortController();
      const signal = controller.signal;
      set({ scope, loading: true });
      void read(JSON.parse(key), signal).then(
        data => { if (!signal.aborted) set({scope, data, loading:false}); },
        error => { if (!signal.aborted) set({scope, error, loading:false}); }
      );
      return () => controller.abort();
    }, [scope, revision]);
    return {
      data: state.scope === scope ? state.data : undefined,
      error: state.scope === scope ? state.error : undefined,
      loading: state.scope !== scope || state.loading,
      refresh: useCallback(() => refresh(resource), [resource, refresh])
    };
  }
`;

const changeHooks = String.raw`  function useChange<A extends { signal?: AbortSignal }, T>(resource: string, operation: string, change: (input: A) => Promise<T>) {
    const pending = useMemo(() => new Set<AbortController>(), [client, sessionKey, resource, operation]);
    const [state, set] = useState<{pending: Set<AbortController>; count: number; error?: unknown}>({pending, count: 0});
    const cancel = useCallback(() => {
      for (const controller of pending) controller.abort();
    }, [pending]);
    useEffect(() => cancel, [cancel]);
    const run = useCallback(async (input: A): Promise<T> => {
      const controller = new AbortController();
      const signal = input.signal ? AbortSignal.any([controller.signal, input.signal]) : controller.signal;
      pending.add(controller);
      set({pending, count: pending.size});
      try {
        const result = await change({ ...input, signal });
        signal.throwIfAborted();
        /* invalidate */
        return result;
      } catch (reason) {
        if (!signal.aborted) set({pending, count: pending.size, error: reason});
        throw reason;
      } finally {
        pending.delete(controller);
        const count = pending.size;
        set(previous => previous.pending === pending ? { ...previous, count } : previous);
      }
    }, [resource, change, pending]);
    return { run, cancel, error: state.pending === pending ? state.error : undefined, loading: state.pending === pending && state.count > 0 };
  }
`;
