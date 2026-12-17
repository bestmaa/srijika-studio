import { pathToFileURL } from 'node:url';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { startAdapterRuntime } from './adapter-runtime.js';
import type { ActionDatabase, RuntimeBindings } from './runtime-bindings.js';

export type { ActionDatabase, RuntimeBindings } from './runtime-bindings.js';
export const adapterVersion = 1;
export type AdapterCapability = 'sessions' | 'storage' | 'queues' | 'cache' | 'gateways';

export interface AdapterRoute {
  readonly resource: string;
  readonly operation: string;
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly success: 200 | 201 | 204;
  readonly owner?: string;
  readonly policy?: string;
  readonly canonical?: boolean;
}

export interface AdapterContext {
  readonly signal: AbortSignal;
  readonly routes: readonly AdapterRoute[];
  dispatch(request: Request): Promise<Response>;
  transaction<T>(task: (db: ActionDatabase) => Promise<T>, signal?: AbortSignal): Promise<T>;
}

export interface AdapterHandle {
  close(): Promise<void>;
}

export interface BackendAdapter extends AdapterHandle {
  readonly version: typeof adapterVersion;
  readonly capabilities: readonly AdapterCapability[];
  start(context: AdapterContext): Promise<void>;
}

export interface AdapterOptions {
  required?: readonly AdapterCapability[];
  signal?: AbortSignal;
}

export async function startBackendAdapter(
  root: string,
  bindings: RuntimeBindings,
  adapter: BackendAdapter,
  options: AdapterOptions = {},
): Promise<AdapterHandle> {
  const { close } = await startAdapterRuntime(root, bindings, adapter, options);
  return { close };
}

export async function loadRuntimeBindings(project: string): Promise<RuntimeBindings> {
  const fs = await SrijikaProjectFileSystem.open(project);
  for (const name of ['srijika.server.ts', 'srijika.server.mjs']) {
    if (!(await fs.isRegularFile(name))) continue;
    const url = pathToFileURL(fs.resolve(name));
    const entry: unknown = await import(url.href).catch((error: unknown) => {
      if (
        name.endsWith('.ts') &&
        error instanceof Error &&
        'code' in error &&
        error.code === 'ERR_UNKNOWN_FILE_EXTENSION' &&
        error.message.includes(fs.resolve(name))
      ) {
        throw new Error(
          'Use Node 22.18+ or enable --experimental-strip-types for srijika.server.ts.',
          { cause: error },
        );
      }
      throw error;
    });
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('default' in entry) ||
      !entry.default ||
      typeof entry.default !== 'object' ||
      !('authenticate' in entry.default) ||
      !('policies' in entry.default) ||
      typeof entry.default.authenticate !== 'function' ||
      !entry.default.policies ||
      typeof entry.default.policies !== 'object'
    )
      throw new Error(
        name + ' must default-export runtime bindings with authenticate and policies.',
      );
    return entry.default as RuntimeBindings;
  }
  throw new Error('Expected srijika.server.ts or srijika.server.mjs in ' + project);
}
