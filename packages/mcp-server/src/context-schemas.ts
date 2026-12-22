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
export const contextInput = z.strictObject({
  ...page,
  target: backendTargetInput.optional(),
  revision,
  compact: z.boolean().default(false),
  tokens: z.number().int().min(1).max(98304).optional(),
  rank: z.enum(['relevance', 'distance']).default('relevance'),
  selector: z.string().min(1).max(1024),
  depth: z.number().int().min(1).max(16).default(8),
  bytes: z.number().int().min(1024).max(98304).default(16384),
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
const contextFields = {
  version: fields.version,
  total: count,
  offset: count,
  nextOffset: fields.nextOffset,
  truncated: fields.truncated,
  budget: z
    .object({ tokens: count, estimatedTokens: count, bytesPerToken: z.literal(3) })
    .optional(),
  revision: hash,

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
      ...contextFields,
      compact: z.literal(true),
      target: z.object(sourceRef),
      items: z.array(
        z.object({
          ...sourceRef,
          relation: z.enum(['caller', 'uses', 'reuse']),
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
          relation: z.enum(['caller', 'uses', 'reuse']),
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
        group: z.enum(['code', 'visual', 'backend', 'browser']),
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
