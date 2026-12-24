import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { ImpactCacheOptions } from './impact-cache.js';
import { digest } from './impact.js';
import { clearSessions, rememberSession, sessionLifetime } from './session-storage.js';

interface Page {
  revision: string;
  items: readonly unknown[];
}

export interface ContextSession {
  session?: string | undefined;
  ack?: string | undefined;
  cache?: ImpactCacheOptions['cache'];
  /** Additional scope such as transport, selected app and target language. */
  scope?: readonly (string | undefined)[];
}

export type SessionPatch<T extends Page> =
  | { session: 'unchanged'; base: string }
  | {
      session: 'changed';
      base: string;
      result: string;
      order: (number | null)[];
      removed: number[];
      page: T;
    };

function fingerprint(value: unknown) {
  return digest(JSON.stringify(value));
}

/** Acknowledge the exact full page held by this client, never a patch or graph revision. */
export function contextAcknowledgement(page: Page) {
  if (
    'session' in page ||
    !Array.isArray(page.items) ||
    page.items.length > 100 ||
    typeof page.revision !== 'string' ||
    'delta' in page
  )
    throw new Error('A complete context or auto task page is required.');
  return fingerprint(page);
}

const retry = 'Invalid session page. Repeat without ack.';

export function restoreContextSession<T extends Page>(wire: T | SessionPatch<T>, base?: T): T {
  if (!('session' in wire)) return wire;
  if (!base || contextAcknowledgement(base) !== wire.base) throw new Error(retry);
  if (wire.session === 'unchanged' && Object.keys(wire).length === 2) return base;
  if (
    wire.session !== 'changed' ||
    !Array.isArray(wire.order) ||
    wire.order.length > 100 ||
    !Array.isArray(wire.removed) ||
    wire.removed.length > base.items.length ||
    !Array.isArray(wire.page?.items) ||
    wire.page.items.length > wire.order.length
  )
    throw new Error(retry);
  const remaining = new Set(base.items.keys());
  let next = 0;
  const items = wire.order.map((index) => {
    if (index === null && next < wire.page.items.length) return wire.page.items[next++];
    if (index === null || !Number.isSafeInteger(index) || !remaining.delete(index))
      throw new Error(retry);
    return base.items[index];
  });
  const restored = { ...wire.page, items };
  if (
    next !== wire.page.items.length ||
    JSON.stringify([...remaining]) !== JSON.stringify(wire.removed) ||
    contextAcknowledgement(restored) !== wire.result
  )
    throw new Error(retry);
  return restored;
}

export function validateSession(options: ContextSession) {
  const { session, ack, cache } = options;
  if (session === undefined && ack !== undefined) throw new Error('Use ack with a session.');
  if (session !== undefined && !/^[a-zA-Z0-9_-]{1,64}$/.test(session))
    throw new Error('Use a session name with 1–64 letters, digits, underscores or hyphens.');
  if (cache !== undefined && !['memory', 'disk', 'off', 'clear'].includes(cache))
    throw new Error('Use cache memory, disk, off or clear.');
}

export async function sessionPage<T extends Page>(
  root: string,
  options: ContextSession,
  request: readonly unknown[],
  page: T,
): Promise<T | SessionPatch<T>> {
  const { session, ack, cache = 'memory', scope } = options;
  if (session === undefined || cache === 'off') return page;
  const fs = await SrijikaProjectFileSystem.open(root);
  const project = digest(fs.root);
  if (cache === 'clear') {
    await clearSessions(project);
    return page;
  }
  const { dev, ino, birthtimeMs } = await fs.inspectDirectory(fs.root);
  const current = {
    key: fingerprint([1, project, dev, ino, birthtimeMs, session, scope, request]),
    page: contextAcknowledgement(page),
    rows: page.items.map(fingerprint),
    expires: Date.now() + sessionLifetime,
  };
  const previous = await rememberSession(project, cache === 'disk', current, ack).catch(
    () => undefined,
  );
  if (!previous) return page;
  const base = previous.page;
  if (base === current.page) return { session: 'unchanged', base };

  // A changed row is a removal and an insertion. Consume identical rows at most once.
  const remaining = new Set(previous.rows.keys());
  const order = current.rows.map((hash) => {
    const index = previous.rows.findIndex((value, i) => value === hash && remaining.has(i));
    if (index < 0) return null;
    remaining.delete(index);
    return index;
  });
  const patch: SessionPatch<T> = {
    session: 'changed',
    base,
    result: current.page,
    order,
    removed: [...remaining],
    page: { ...page, items: page.items.filter((_, index) => order[index] === null) },
  };
  return Buffer.byteLength(JSON.stringify(patch)) < Buffer.byteLength(JSON.stringify(page))
    ? patch
    : page;
}
