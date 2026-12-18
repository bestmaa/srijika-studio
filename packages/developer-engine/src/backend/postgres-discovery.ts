import { resourceSuffixes } from './declaration-readers.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { databaseDriver, openBackendDatabase } from './database.js';
import { readMigrations } from './migrations.js';
import {
  baselineFile,
  postgresBaseline,
  readExternalBaseline,
  readProjectJson,
  savePostgresBaseline,
} from './postgres-baseline.js';
import { readPostgresCatalog } from './postgres-catalog.js';
import {
  checkSchemas,
  discoveryTables,
  mapPostgresResources,
  parsePostgresMapping,
  type PostgresResources,
} from './postgres-mapping.js';

export interface DiscoveryOptions {
  schemas?: readonly string[];
  map?: string;
  adopt?: string;
  verify?: boolean;
}

async function catalog(
  root: string,
  schemas: readonly string[],
  connectionString?: string,
  selection?: readonly { schema: string; table: string }[],
) {
  checkSchemas(schemas);
  if (!connectionString && (await databaseDriver(root)) !== 'postgres')
    throw new Error('Discovery requires a PostgreSQL project.');
  const db = await openBackendDatabase(root, 'runtime', connectionString);
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query('SET LOCAL search_path = pg_catalog');
    await db.query("SET LOCAL statement_timeout = '15s'");
    return await readPostgresCatalog(db, schemas, selection);
  } finally {
    try {
      await db.query('ROLLBACK');
    } finally {
      await db.close();
    }
  }
}

async function mapping(fs: SrijikaProjectFileSystem, path: string) {
  if (
    !path.endsWith('.json') ||
    path.includes('\\') ||
    path.includes(':') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('Choose a project-relative mapping JSON file.');
  return parsePostgresMapping(await readProjectJson(fs, path));
}

async function checkOwners(fs: SrijikaProjectFileSystem, resources: PostgresResources) {
  const schema = (await readMigrations(fs.root)).at(-1)?.schema ?? {};
  for (const { resource } of resources) {
    const base = 'src/features/' + resource + '/' + resource;
    if (
      Object.hasOwn(schema, resource) ||
      (await Promise.all(resourceSuffixes.map((suffix) => fs.isRegularFile(base + suffix)))).some(
        Boolean,
      )
    )
      throw new Error(
        'Resource already belongs to a managed declaration or migration: ' + resource,
      );
  }
}

export interface DiscoveryReport {
  tables: ReturnType<typeof discoveryTables>;
  resources?: PostgresResources;
  reviewId?: string;
  adopted?: boolean;
  verified?: boolean;
  file?: string;
}

export async function discoverBackendDatabase(
  root: string,
  options: DiscoveryOptions,
  connectionString?: string,
): Promise<DiscoveryReport> {
  const fs = await SrijikaProjectFileSystem.open(root);
  const { verify, adopt, map } = options;
  if (verify && (map !== undefined || adopt !== undefined || options.schemas !== undefined))
    throw new Error('Use --verify alone to check the reviewed baseline.');
  if (adopt !== undefined && (!map || !/^[a-f0-9]{64}$/u.test(adopt)))
    throw new Error('Adoption requires --map and the reviewed mapping ID.');
  const saved = verify ? await readExternalBaseline(fs) : undefined;
  if (verify && !saved) throw new Error('No reviewed migration baseline exists.');
  const selected = saved?.selections ?? (map !== undefined ? await mapping(fs, map) : undefined);
  const schemas = saved?.schemas ?? options.schemas ?? [];
  const relations = await catalog(fs.root, schemas, connectionString, saved?.selections);
  const tables = discoveryTables(relations);
  if (!selected) return { tables };
  const resources = mapPostgresResources(relations, selected);
  await checkOwners(fs, resources);
  const plan = postgresBaseline(resources);
  const reviewed = saved?.reviewId ?? adopt;
  if (reviewed !== undefined && reviewed !== plan.reviewId)
    throw new Error(
      'Stale mapping or database drift. Review the current catalog and mapping again.',
    );
  if (adopt !== undefined) await savePostgresBaseline(fs, plan);
  return {
    tables,
    resources,
    reviewId: plan.reviewId,
    file: baselineFile,
    ...(verify && { verified: true }),
    ...(adopt && { adopted: true }),
  };
}
