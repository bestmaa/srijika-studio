import { setTimeout, clearTimeout } from 'node:timers';
import { randomBytes } from 'node:crypto';
import type { SqlConnection } from '../database.js';
import type { BackendResource } from '../model.js';
import { project } from '../operation-types.js';
import type { CacheBinding, Call, Row, Scope } from '../runtime-bindings.js';
import { decode, digest, encode } from './envelope.js';
import { membership } from './membership.js';

function label(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= 512;
}
function partition(binding: CacheBinding, call: Call, scope: Scope) {
  if (call.operation !== 'read' || !call.id || call.input !== undefined || call.query?.size) return;
  try {
    const group = binding.scope(
      { ...call, ...(call.query && { query: new URLSearchParams(call.query) }) },
      {
        ...scope,
        ...(scope.where && { where: { ...scope.where } }),
        ...(scope.readable && { readable: [...scope.readable] }),
        ...(scope.writable && { writable: [...scope.writable] }),
      },
    );
    if (!group || !label(group.tenant)) return;
    if (group.kind === 'public' && call.actor == null && !Object.keys(scope.where ?? {}).length)
      return ['public', group.tenant];
    if (group.kind === 'actor' && call.actor != null && label(group.actor))
      return ['actor', group.tenant, group.actor];
  } catch {
    return;
  }
}

async function optional<T>(run: () => T | Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), 100);
    });
    return await Promise.race([run(), timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export interface Lookup {
  hit?: { data: Row };
  publish?: (data: Row) => Promise<void>;
}
export function readCache(binding?: CacheBinding) {
  if (!binding) return;
  const { namespace, ttlMs, provider } = binding;
  if (
    !/^[a-zA-Z0-9_-]{1,64}$/u.test(namespace) ||
    !Number.isSafeInteger(ttlMs) ||
    ttlMs < 1 ||
    ttlMs > 86400000
  )
    throw new Error('Invalid read cache namespace or lifetime.');
  let secret = randomBytes(32);
  return {
    async invalidate(this: void) {
      secret = randomBytes(32);
      await optional(() => provider.invalidate(namespace));
    },
    async lookup(
      db: SqlConnection,
      resource: BackendResource,
      call: Call,
      policy: Scope,
    ): Promise<Lookup | undefined> {
      const group = partition(binding, call, policy);
      if (!group) return;
      const generation = secret;
      const row = await membership(db, resource, call, policy);
      const key =
        namespace +
        ':' +
        digest(
          generation,
          JSON.stringify([
            group,
            resource.id,
            call.id,
            resource.operations['read']!.policy,
            policy.readable ?? null,
            row,
          ]),
        );
      const cached = await optional(async () =>
        decode(generation, key, await provider.read(key), ttlMs),
      );
      if (cached && secret === generation)
        return { hit: { data: project(resource, policy, cached) } };
      return {
        async publish(data) {
          if (secret !== generation) return;
          await optional(() => {
            const value = encode(
              generation,
              key,
              Date.now() + ttlMs,
              project(resource, policy, data),
            );
            if (value) return provider.write(key, value, ttlMs);
          });
        },
      };
    },
  };
}
