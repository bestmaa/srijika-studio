import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { digest } from './backend/impact.js';
import { safeClaimPath } from './claim-scope.js';

export const maxHandoffBytes = 24 * 1024;
export const maxHandoffFiles = 16;
export const maxContractFacts = 32;
export const maxDecisionRefs = 8;
const hash = Type.String({ pattern: '^[0-9a-f]{64}$' });
const label = Type.String({ pattern: '^[a-z][a-z0-9_-]{0,63}$' });
const position = Type.Integer({ minimum: 1, maximum: 10_000_000 });
const count = Type.Integer({ minimum: 0, maximum: 100_000 });
const strict = { additionalProperties: false };
const path = Type.String({ minLength: 1, maxLength: 1024 });
const text = Type.String({ minLength: 1, maxLength: 1024 });
const state = Type.Union([
  Type.Literal('queued'),
  Type.Literal('active'),
  Type.Literal('paused'),
  Type.Literal('blocked'),
  Type.Literal('failed'),
  Type.Literal('cancelled'),
  Type.Literal('verified'),
]);
const blocker = Type.Union([
  Type.Literal('credential'),
  Type.Literal('device'),
  Type.Literal('approval'),
  Type.Literal('dependency'),
  Type.Literal('revision'),
  Type.Literal('retries'),
  Type.Literal('permission'),
]);
const kind = Type.Union([
  Type.Literal('resource'),
  Type.Literal('field'),
  Type.Literal('operation'),
  Type.Literal('contract'),
  Type.Literal('export'),
]);
const decision = Type.Union([
  Type.Literal('decision'),
  Type.Literal('rejected'),
  Type.Literal('fix'),
  Type.Literal('dependency'),
]);
const body = Type.Object(
  {
    version: Type.Literal(1),
    source: Type.Object(
      {
        goal: label,
        revision: hash,
        state,
        stale: Type.Boolean(),
        open: Type.Array(blocker, { maxItems: 7, uniqueItems: true }),
        criteria: count,
        reportedEvidence: count,
        checkpoints: count,
        remainingChecks: count,
      },
      strict,
    ),
    recipient: Type.Object({ task: label, checkout: hash, revision: hash }, strict),
    questions: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 8 }),
    evidence: Type.Array(count, { maxItems: 16, uniqueItems: true }),
    files: Type.Array(
      Type.Object(
        {
          path,
          digest: hash,
          owner: text,
          claim: Type.Optional(hash),
        },
        strict,
      ),
      { maxItems: maxHandoffFiles },
    ),
    contracts: Type.Array(
      Type.Object(
        {
          file: count,
          id: text,
          kind,
          line: position,
          column: position,
        },
        strict,
      ),
      { maxItems: maxContractFacts },
    ),
    decisions: Type.Array(
      Type.Object(
        {
          file: count,
          id: hash,
          category: decision,
        },
        strict,
      ),
      { maxItems: maxDecisionRefs },
    ),
    omitted: Type.Object({ files: count, contracts: count, decisions: count }, strict),
  },
  strict,
);
const envelope = Type.Object({ id: hash, ...body.properties }, strict);
export type HandoffBody = Static<typeof body>;
export type ProjectHandoff = Static<typeof envelope>;

function json(value: unknown) {
  // Untrusted JSON may reorder object keys in transit.
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    return Object.fromEntries(
      Object.entries(entry).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
    );
  });
}

export function handoffEnvelope(value: HandoffBody): ProjectHandoff {
  return { id: digest(json(value)), ...value };
}

export function parseProjectHandoff(input: string): ProjectHandoff {
  if (Buffer.byteLength(input, 'utf8') > maxHandoffBytes)
    throw new Error('Handoff exceeds 24 KiB.');
  const value: unknown = JSON.parse(input);
  if (!Value.Check(envelope, value)) throw new Error('Invalid project handoff format.');
  const { id, ...payload } = value;
  const rows = new Set(payload.files.map(({ path }) => path));
  if (
    digest(json(payload)) !== id ||
    rows.size !== payload.files.length ||
    payload.files.some(({ path }) => !safeClaimPath(path)) ||
    [...payload.contracts, ...payload.decisions].some(({ file }) => file >= payload.files.length) ||
    payload.evidence.some((file) => file >= payload.files.length) ||
    payload.source.remainingChecks + payload.source.reportedEvidence !== payload.source.criteria
  )
    throw new Error('Invalid project handoff references.');
  return value;
}
