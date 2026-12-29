import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import semver from 'semver';
import { version } from '../extension-validation.js';
import {
  closed,
  expiry,
  id,
  verifiedConnection,
  withCurrentConnection,
  type Connection,
} from '../backend/modules/connector/session.js';
import { moduleName } from '../backend/modules/portable/manifest.js';
import { fetchText, trustedOrigin } from '../backend/modules/registry/network.js';
import {
  manifestLimit,
  parseProductPack,
  parseUniqueJson,
  productPackDigest,
  type ProductPackManifest,
} from './manifest.js';

const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const optionalHash = Type.Union([hash, Type.Null()]);
const count = Type.Integer({ minimum: 0, maximum: 4096 });
const intentSchema = Type.Object(
  {
    id,
    project: id,
    device: id,
    packId: id,
    packDigest: hash,
    kind: Type.Union([Type.Literal('install'), Type.Literal('upgrade'), Type.Literal('rollback')]),
    revision: hash,
    name: moduleName,
    version: Type.String({ maxLength: 96 }),
    previousDigest: optionalHash,
    planId: optionalHash,
    expiresAt: expiry,
    state: Type.Union([
      Type.Literal('queued'),
      Type.Literal('planned'),
      Type.Literal('approved'),
      Type.Literal('applying'),
    ]),
    fileCount: Type.Union([count, Type.Null()]),
    migrationDigest: optionalHash,
    migrationApproved: Type.Boolean(),
    receipt: Type.Null(),
  },
  closed,
);
const response = Type.Object(
  { intent: Type.Union([intentSchema, Type.Null()]), manifest: Type.Optional(Type.Unknown()) },
  closed,
);
const review = Type.Object(
  { planId: hash, fileCount: count, migrationDigest: optionalHash },
  closed,
);
const receipt = Type.Object(
  {
    outcome: Type.Union([
      Type.Literal('applied'),
      Type.Literal('failed'),
      Type.Literal('interrupted'),
    ]),
    resultRevision: optionalHash,
    recoveryDigest: optionalHash,
  },
  closed,
);
const acknowledged = Type.Object({ id }, closed);
const claim = Type.Object({ id, migrationDigest: optionalHash }, closed);

export type ProductPackIntent = Static<typeof intentSchema>;
export type ProductPackReview = Static<typeof review>;
export type ProductPackReceipt = Static<typeof receipt>;
export type NextProductPackIntent = {
  intent: ProductPackIntent | null;
  manifest?: ProductPackManifest;
};

function check(session: Connection, intent: ProductPackIntent, allowRecovery = false) {
  if (
    !Value.Check(intentSchema, intent) ||
    session.connectionId !== intent.device ||
    session.projectId !== intent.project ||
    (!allowRecovery && intent.expiresAt <= Date.now()) ||
    !version(intent.version) ||
    !semver.valid(intent.version)
  )
    throw new Error('Invalid, expired or mismatched pack request.');
  const queued = intent.state === 'queued';
  if (
    (intent.previousDigest === null) !== (intent.kind === 'install') ||
    intent.previousDigest === intent.packDigest ||
    (intent.planId === null) !== queued ||
    (intent.fileCount === null) !== queued ||
    (queued && intent.migrationDigest !== null) ||
    (intent.migrationApproved && !intent.migrationDigest)
  )
    throw new Error('Inconsistent pack request.');
  return {
    id: intent.id,
    project: intent.project,
    revision: intent.revision,
    packDigest: intent.packDigest,
    planId: intent.planId,
  };
}

async function request<T>(
  root: string,
  operation: 'next-pack' | 'plan-pack' | 'claim-pack' | 'receipt-pack',
  body: (session: Connection) => object,
  read: (session: Connection, value: unknown) => T,
) {
  const local = await verifiedConnection(root);
  const { session } = local;
  if (session.scope !== 'actions')
    throw new Error('Use a project connection with the actions scope.');
  return withCurrentConnection(local, async () => {
    const payload = { ...body(session), connectionId: session.connectionId };
    const url = trustedOrigin(session.origin) + '/api/connector/v1/' + operation;
    const text = await fetchText(
      url,
      operation === 'next-pack' ? manifestLimit + 16384 : 16384,
      session.token,
      payload,
    );
    if (session.expiresAt <= Date.now()) throw new Error('Connection expired.');
    return read(session, parseUniqueJson(text));
  });
}

export function nextProductPackIntent(root: string): Promise<NextProductPackIntent> {
  return request(
    root,
    'next-pack',
    () => ({}),
    (session, value) => {
      if (!Value.Check(response, value)) throw new Error('Invalid pack request.');
      const { intent } = value;
      if (intent) check(session, intent, intent.state === 'applying');
      if (!intent || intent.state === 'applying') {
        if (value.manifest !== undefined) throw new Error('Unexpected pack manifest.');
        return { intent };
      }
      const manifest = parseProductPack(value.manifest);
      if (
        manifest.name !== intent.name ||
        manifest.version !== intent.version ||
        productPackDigest(manifest) !== intent.packDigest
      )
        throw new Error('Unexpected pack identity or digest.');
      return { intent, manifest };
    },
  );
}

function acknowledgement(intent: ProductPackIntent, value: unknown) {
  if (!Value.Check(acknowledged, value) || value.id !== intent.id)
    throw new Error('Invalid pack acknowledgement.');
  return value;
}

export function planProductPackIntent(
  root: string,
  intent: ProductPackIntent,
  plan: ProductPackReview,
) {
  return request(
    root,
    'plan-pack',
    (session) => {
      const binding = check(session, intent);
      if (intent.state !== 'queued' || !Value.Check(review, plan))
        throw new Error('Expected a queued pack and an exact plan.');
      return { ...binding, ...plan };
    },
    (_, value) => acknowledgement(intent, value),
  );
}

export function claimProductPackIntent(root: string, intent: ProductPackIntent) {
  return request(
    root,
    'claim-pack',
    (session) => {
      const binding = check(session, intent);
      if (intent.state !== 'approved' || (intent.migrationDigest && !intent.migrationApproved))
        throw new Error('Wait for separate pack plan and migration approvals.');
      return binding;
    },
    (_, value) => {
      if (
        !Value.Check(claim, value) ||
        value.id !== intent.id ||
        value.migrationDigest !== intent.migrationDigest ||
        intent.expiresAt <= Date.now()
      )
        throw new Error('Invalid or expired pack claim.');
      return value;
    },
  );
}

export function receiptProductPackIntent(
  root: string,
  intent: ProductPackIntent,
  result: ProductPackReceipt,
) {
  return request(
    root,
    'receipt-pack',
    (session) => {
      const binding = check(session, intent, true);
      if (
        (intent.state !== 'approved' && intent.state !== 'applying') ||
        !Value.Check(receipt, result) ||
        (result.outcome === 'applied'
          ? !result.resultRevision || result.resultRevision === intent.revision
          : result.resultRevision !== null)
      )
        throw new Error('Expected a claimed pack and its exact outcome.');
      return { ...binding, ...result };
    },
    (_, value) => acknowledgement(intent, value),
  );
}
