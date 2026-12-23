import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, unlink } from 'node:fs/promises';
import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { checkSchemas, parsePostgresMapping, type PostgresResources } from './postgres-mapping.js';

export const baselineFile = 'migrations/srijika.baseline.json';
const maxBytes = 4 * 1024 * 1024;
const digest = Type.String({ pattern: '^[a-f0-9]{64}$' });
const closed = { additionalProperties: false };
const field = Type.Object(
  {
    name: Type.String(),
    column: Type.String(),
    type: Type.String(),
    primary: Type.Boolean(),
    private: Type.Boolean(),
    required: Type.Boolean(),
  },
  closed,
);
const owner = Type.Object(
  {
    schema: Type.String(),
    table: Type.String(),
    resource: Type.String(),
    fingerprint: digest,
    primaryKey: Type.Optional(
      Type.Array(Type.String(), { minItems: 2, maxItems: 1600, uniqueItems: true }),
    ),
    fields: Type.Array(field, { minItems: 1, maxItems: 1600 }),
  },
  closed,
);
const shape = Type.Object(
  {
    version: Type.Literal(1),
    kind: Type.Literal('srijika.postgres.baseline'),
    resources: Type.Array(owner, { minItems: 1, maxItems: 512 }),
    reviewId: digest,
  },
  closed,
);

function seal(resources: unknown) {
  const content = { version: 1 as const, kind: 'srijika.postgres.baseline' as const, resources };
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export function postgresBaseline(resources: PostgresResources) {
  return {
    version: 1 as const,
    kind: 'srijika.postgres.baseline' as const,
    resources,
    reviewId: seal(resources),
  };
}

export async function readProjectJson(fs: SrijikaProjectFileSystem, path: string) {
  const { source } = await fs.readText(path, maxBytes);
  try {
    const data: unknown = JSON.parse(source);
    return data;
  } catch {
    throw new Error('Expected valid JSON in the mapping or baseline file.');
  }
}

export async function readExternalBaseline(fs: SrijikaProjectFileSystem) {
  if (!(await fs.isRegularFile(baselineFile))) return;
  const input = await readProjectJson(fs, baselineFile);
  if (!Value.Check(shape, input) || input.reviewId !== seal(input.resources))
    throw new Error('Invalid or edited migration baseline. Restore the reviewed file.');
  const schemas = [...new Set(input.resources.map((r) => r.schema))].sort();
  checkSchemas(schemas);
  const selections = parsePostgresMapping({
    version: 1,
    resources: input.resources.map(({ schema, table, resource, fields }) => ({
      schema,
      table,
      resource,
      fields: Object.fromEntries(fields.map((f) => [f.name, f.column])),
      expose: fields.filter((f) => !f.private).map((f) => f.name),
    })),
  });
  return { schemas, selections, reviewId: input.reviewId };
}

export async function assertExternalOwners(
  fs: SrijikaProjectFileSystem,
  managed: readonly string[],
) {
  const baseline = await readExternalBaseline(fs);
  if (baseline?.selections.some((s) => managed.includes(s.resource)))
    throw new Error('A managed resource conflicts with an externally owned baseline resource.');
}

export async function savePostgresBaseline(
  fs: SrijikaProjectFileSystem,
  baseline: ReturnType<typeof postgresBaseline>,
) {
  const text = JSON.stringify(baseline, null, 2) + '\n';
  if (Buffer.byteLength(text) > maxBytes) throw new Error('Baseline exceeds 4 MiB.');
  await mkdir(fs.resolve('migrations'), { mode: 0o700 }).catch((error: unknown) => {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  });
  await fs.inspectDirectory('migrations');
  const tmp = fs.resolve('migrations/.baseline-' + randomUUID());
  const handle = await open(tmp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.inspectDirectory('migrations');
    await link(tmp, fs.resolve(baselineFile)).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
        throw new Error('A baseline already exists. Refusing to overwrite it.');
      throw error;
    });
  } finally {
    await unlink(tmp);
  }
}
