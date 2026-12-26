import { lstat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { SrijikaProjectFileSystem } from '../../../project-filesystem.js';
import { digest } from '../files.js';
import { readInstallation } from '../lifecycle/inspection.js';
import { fetchText, parseResponse, privateStorage, trustedOrigin } from '../registry/network.js';

export const closed = { additionalProperties: false };
export const id = Type.String({ pattern: '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,95}$' });
export const expiry = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const secret = Type.String({ pattern: '^[A-Za-z0-9._~-]{32,512}$' });
const selection = {
  organizationId: id,
  projectId: id,
  scope: Type.Union([Type.Literal('inventory'), Type.Literal('actions')]),
};
const request = Type.Object({ origin: Type.String(), ...selection }, closed);
const challenge = Type.Object(
  {
    userCode: Type.String({ pattern: '^[A-Za-z0-9-]{6,32}$' }),
    deviceCode: secret,
    expiresAt: expiry,
  },
  closed,
);
const grant = Type.Object({ ...selection, connectionId: id, expiresAt: expiry }, closed);
const credentials = Type.Object({ ...grant.properties, token: secret }, closed);
const pending = Type.Object({ ...request.properties, ...challenge.properties }, closed);
const active = Type.Object({ ...request.properties, ...credentials.properties }, closed);
const ok = Type.Object({ ok: Type.Literal(true) }, closed);

export type ProjectConnectionRequest = Static<typeof request>;
export type Connection = Static<typeof active>;

export async function localState(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const { dev, ino } = await lstat(fs.root, { bigint: true });
  const key = digest(JSON.stringify([fs.root, String(dev), String(ino)]));
  const store = await privateStorage(fs.root);
  const file = key + '.device';
  const source = await store.read(file, 8192);
  const session = source === undefined ? undefined : parseResponse(source);
  if (session !== undefined && !Value.Check(pending, session) && !Value.Check(active, session))
    throw new Error('Invalid saved project connection.');
  return { fs, store, file, session };
}

type Checkout = Awaited<ReturnType<typeof localState>>;

async function withPairingChange<T>({ store, file }: Checkout, work: () => Promise<T>) {
  const lease = file + '.lock';
  for (let attempt = 0; ; attempt++) {
    try {
      await store.create(lease, String(process.pid));
      break;
    } catch (cause) {
      if (!(cause instanceof Error && 'code' in cause && cause.code === 'EEXIST')) throw cause;
      if (attempt === 20)
        throw new Error('Pairing is busy. Retry after the current operation.', { cause });
      await delay(25);
    }
  }
  try {
    return await work();
  } finally {
    await store.remove(lease);
  }
}

function details(value: ProjectConnectionRequest) {
  const { organizationId, projectId, scope } = value;
  return { organizationId, projectId, scope };
}

function sameScope(a: ProjectConnectionRequest, b: Static<typeof grant>) {
  return (
    a.organizationId === b.organizationId && a.projectId === b.projectId && a.scope === b.scope
  );
}

async function send(origin: string, op: string, body: object, token?: string) {
  return parseResponse(
    await fetchText(trustedOrigin(origin) + '/api/connector/v1/' + op, 16384, token, body),
  );
}

export function post(session: Connection, op: string, body: object = {}) {
  return send(session.origin, op, { ...body, connectionId: session.connectionId }, session.token);
}

export async function acknowledge(session: Connection, op: string, body: object = {}) {
  if (!Value.Check(ok, await post(session, op, body)))
    throw new Error('Connection request declined.');
}

export async function startProjectConnection(root: string, options: ProjectConnectionRequest) {
  if (!Value.Check(request, options)) throw new Error('Select an organization, project and scope.');
  const origin = trustedOrigin(options.origin);
  const selected = details(options);
  const local = await localState(root);
  const { fs, store, file, session } = local;
  if (session) throw new Error('Disconnect the existing pairing first.');
  const installation = await readInstallation(fs.root, { app: 'api' });
  if (installation.fs.root !== fs.root) throw new Error('Pair the complete project root.');
  const result = await send(origin, 'start', selected);
  if (
    !Value.Check(challenge, result) ||
    result.expiresAt <= Date.now() ||
    result.expiresAt > Date.now() + 900000
  )
    throw new Error('Invalid or expired pairing code.');
  await withPairingChange(local, () =>
    store.create(file, JSON.stringify({ origin, ...selected, ...result })),
  );
  const { userCode, expiresAt } = result;
  return {
    ...selected,
    verificationUrl: origin + '/connect?code=' + userCode,
    userCode,
    expiresAt,
  };
}

export async function approveProjectConnection(root: string) {
  const local = await localState(root);
  const { session, store, file } = local;
  if (!session || !('deviceCode' in session) || session.expiresAt <= Date.now())
    throw new Error('No pending pairing or code expired.');
  const result = await send(session.origin, 'exchange', { deviceCode: session.deviceCode });
  if (
    !Value.Check(credentials, result) ||
    !sameScope(session, result) ||
    session.expiresAt <= Date.now() ||
    result.expiresAt <= Date.now()
  )
    throw new Error('Approval missing, expired or for a different project or scope.');
  const next = { origin: session.origin, ...result };
  const registered = await withPairingChange(local, async () => {
    const saved = await store.read(file, 8192);
    if (saved === JSON.stringify(next)) return true;
    if (saved !== JSON.stringify(session)) return false;
    await store.save(file, JSON.stringify(next));
    return true;
  });
  if (!registered) {
    await acknowledge(next, 'disconnect').catch(() => undefined);
    throw new Error('Pairing was replaced or disconnected.');
  }
  return {
    state: 'connected',
    ...details(session),
    connectionId: result.connectionId,
    expiresAt: result.expiresAt,
  };
}

async function verify(session: Connection) {
  if (session.expiresAt <= Date.now()) throw new Error('Connection expired.');
  const result = await post(session, 'status');
  if (
    !Value.Check(grant, result) ||
    !sameScope(session, result) ||
    result.connectionId !== session.connectionId ||
    result.expiresAt !== session.expiresAt ||
    result.expiresAt <= Date.now()
  )
    throw new Error('Project connection expired, changed or revoked.');
}

export async function verifiedConnection(root: string) {
  const local = await localState(root);
  const { session } = local;
  if (!session || !('token' in session)) throw new Error('No approved project connection.');
  await verify(session);
  return { ...local, session };
}

export async function withCurrentConnection<T>(
  local: Awaited<ReturnType<typeof verifiedConnection>>,
  work: () => Promise<T>,
) {
  return withPairingChange(local, async () => {
    if ((await local.store.read(local.file, 8192)) !== JSON.stringify(local.session))
      throw new Error('Pairing was replaced or disconnected.');
    return work();
  });
}

export async function projectConnectionStatus(root: string) {
  const { session } = await localState(root);
  if (!session) return { state: 'disconnected' };
  const summary = { origin: session.origin, ...details(session), expiresAt: session.expiresAt };
  if (session.expiresAt <= Date.now()) return { ...summary, state: 'expired' };
  if ('deviceCode' in session) return { ...summary, state: 'pending' };
  const state = await verify(session).then(
    () => 'connected',
    () => 'unverified',
  );
  return { ...summary, connectionId: session.connectionId, state };
}

export async function disconnectProject(root: string) {
  const local = await localState(root);
  const session = await withPairingChange(local, async () => {
    const { session, file, store } = await localState(root);
    if (file !== local.file) throw new Error('The project root changed.');
    await store.remove(file);
    return session;
  });
  const revoked =
    session && 'token' in session
      ? await acknowledge(session, 'disconnect').then(
          () => true,
          () => false,
        )
      : false;
  return { state: 'disconnected', revoked };
}
