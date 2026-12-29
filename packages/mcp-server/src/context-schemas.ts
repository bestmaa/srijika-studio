import * as z from 'zod/v4';
import { moduleNames } from '@srijika/developer-engine';

const text = z.string();
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().nonnegative();
const page = {
  version: z.literal(1).default(1),
  offset: count.default(0),
  limit: z.number().int().min(1).max(100).default(40),
};
const revision = hash.optional();
const app = z.literal('api').optional();
export const backendTargetInput = z.enum(['typescript', 'go', 'rust', 'python']);
const backendMode = z.enum(['managed', 'hybrid', 'architecture-only']);
const selection = { target: backendTargetInput.optional(), mode: backendMode.optional() };
const profile = z.enum(['all', 'code', 'visual']);
const kind = z.enum(['module', 'setup']);
export const sessionInput = {
  session: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .optional(),
  ack: z.string().max(64).optional(),
};
export const contextInput = z.strictObject({
  live: z
    .boolean()
    .optional()
    .describe('Use the shared local inspection session for a Compact V2 page.'),
  ...page,
  ...sessionInput,
  target: backendTargetInput.optional(),
  revision,
  compact: z.boolean().default(false),
  compactV2: z.boolean().default(false),
  evidence: z.boolean().default(false),
  quality: z.boolean().default(false),
  expand: z.string().min(1).max(1024).optional(),
  layer: z.number().int().min(1).max(4).optional(),
  estimate: z.boolean().optional(),
  deepDepth: z.number().int().min(1).max(4).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  budget: z.enum(['small', 'medium', 'large', 'auto']).optional(),
  delta: z.union([z.literal('new'), hash]).optional(),
  tokens: z.number().int().min(1).max(98304).optional(),
  rank: z.enum(['relevance', 'distance']).default('relevance'),
  selector: z.string().min(1).max(1024),
  depth: z.number().int().min(1).max(16).default(8),
  bytes: z.number().int().min(1024).max(98304).default(16384),
});
export const workspaceContextInput = contextInput.extend({
  app: z.string().min(1).max(514).optional().describe('Version 3 registry ID or ./relative-root'),
});
export const checkInput = z.strictObject({
  ...page,
  target: backendTargetInput.optional(),
  revision,
  app,
  profile: profile.default('all'),
  file: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!\/)[^:\\\0]+$/)
    .optional(),
});
export const previewInput = z.strictObject({
  ...page,
  target: backendTargetInput.optional(),
  app,
  kind,
  module: z.enum(moduleNames).optional(),
  ui: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,63}$/)
    .optional(),
  expectedPlanId: hash.optional(),
});
const fields = {
  version: z.literal(1),
  documentation: text,
  offset: count,
  total: count,
  nextOffset: count.nullable(),
  truncated: z.boolean(),
};
const location = { file: text, line: count, column: count };
const node = z.object({
  id: text,
  kind: text,
  label: text,
  location: z.object({ ...location, start: count.optional(), end: count.optional() }),
  app: text.optional(),
  resource: text.optional(),
});
const sourceRef = { id: text, kind: text, ...location };
const relation = z.enum(['caller', 'uses', 'reuse']);
const evidence = z
  .object({
    withheld: z.boolean().optional(),
    confidence: z.literal('inferred'),
    matches: z
      .array(
        z.object({
          line: count,
          column: count,
          excerpt: z.array(z.object({ line: count, column: count, text: text.max(160) })).max(3),
        }),
      )
      .max(3),
    truncated: z.boolean(),
  })
  .meta({ id: 'SrijikaContextEvidence' });
const refRow = [text.nullable(), text, text, count, count] as const;
const compactRow = [...refRow, relation, count, z.union([z.literal(0), z.literal(1)])] as const;
const quality = z
  .object({
    analysis: z.enum(['complete', 'incomplete', 'empty']),
    coverage: z.object({ included: count, reachable: count }),
    omitted: z.object({ before: count, after: count, budget: count }),
    unresolvedImports: count,
    missingDependencies: count,
    restricted: z.literal(true).optional(),
    receipt: z.enum(['stale', 'current', 'unverifiable']).optional(),
    evidence: z.enum(['current', 'unverifiable', 'truncated', 'none']).optional(),
    next: z.array(text).max(3),
  })
  .meta({ id: 'SrijikaContextQuality' });
const contextFields = {
  quality: quality.optional(),
  withheld: count.optional(),
  version: fields.version,
  total: count,
  offset: count,
  nextOffset: fields.nextOffset,
  truncated: fields.truncated,
  budget: z
    .object({
      tokens: count,
      size: z.enum(['small', 'medium', 'large']).optional(),
      estimatedTokens: count,
      bytesPerToken: z.literal(3),
    })
    .optional(),
  revision: hash,
  delta: z
    .object({
      status: z.enum(['fresh', 'unchanged', 'changed']),
      receipt: hash.nullable(),
      added: z.array(count).optional(),
      edited: z.array(count).optional(),
      removed: z.array(count).optional(),
      order: z.array(count.nullable()).optional(),
    })
    .optional(),
  backend: z
    .object({ target: backendTargetInput, mode: backendMode, readOnly: z.boolean() })
    .optional(),
  owner: text,
  depth: count,
  depthLimited: z.boolean(),
  tests: z.array(text),
};
export const contextOutput = {
  result: z.union([
    z.object({
      layer: count,
      bytes: count,
      estimatedTokens: count,
      bytesPerToken: z.literal(3),
      fits: z.boolean(),
    }),
    z.looseObject({
      version: fields.version,
      layer: z.number().int().min(2).max(4),
      revision: hash,
      item: text,
    }),
    z.object({
      version: fields.version,
      revision: hash,
      backend: contextFields.backend,
      budget: contextFields.budget,
      origin: text,
      target: text,
      relation,
      hops: z
        .array(
          z.object({
            id: text,
            relation,
            reason: text,
            status: z.enum(['observed', 'declared', 'inferred']),
            location: node.shape.location,
            evidence: evidence.optional(),
          }),
        )
        .min(1)
        .max(16),
    }),
    z.object({ session: z.literal('unchanged'), base: hash }),
    z.object({
      session: z.literal('changed'),
      base: hash,
      result: hash,
      order: z.array(count.nullable()),
      removed: z.array(count),
      page: z.looseObject({ items: z.array(z.unknown()) }),
    }),
    z.object({
      ...contextFields,
      version: z.literal(2),
      compact: z.literal(true),
      target: z.tuple(refRow),
      items: z.array(z.union([z.tuple(compactRow), z.tuple([...compactRow, evidence])])),
    }),
    z.object({
      ...contextFields,
      compact: z.literal(true),
      target: z.object(sourceRef),
      items: z.array(
        z.object({
          ...sourceRef,
          relation,
          evidence: evidence.optional(),
          distance: count,
          inferred: z.literal(true).optional(),
        }),
      ),
    }),
    z.object({
      ...contextFields,
      target: node,
      documentation: text,
      followUp: text.nullable(),
      items: z.array(
        z.object({
          node,
          owner: text,
          path: z.array(text),
          relation,
          evidence: evidence.optional(),
          reason: text,
        }),
      ),
    }),
  ]),
};
export const checkOutput = {
  result: z.object({
    ...fields,
    ...selection,
    revision: hash,
    profile,
    blocked: z.boolean(),
    kind: z.enum(['react', 'browser', 'api', 'workspace']),
    items: z.array(
      z.object({
        ...location,
        id: hash.optional(),
        start: count.optional(),
        end: count.optional(),
        code: text,
        severity: z.enum(['error', 'warning']),
        message: text,
        group: z.enum(['code', 'visual', 'backend', 'browser', 'product']),
      }),
    ),
  }),
};
export const previewOutput = {
  result: z.object({
    ...fields,
    ...selection,
    planId: hash,
    app: text,
    kind,
    driver: text,
    modules: z.array(text),
    resources: z.array(text),
    warnings: z.array(text),
    registration: text.nullable(),
    items: z.array(
      z.union([
        z.object({
          path: text,
          status: z.enum(['create', 'update', 'unchanged', 'conflict']),
          edited: z.boolean(),
        }),
        z.object({ id: text, status: z.enum(['recorded', 'proposed']), checksum: text.optional() }),
      ]),
    ),
  }),
};
