import { createHash } from 'node:crypto';
import { disclosurePolicy, type DisclosurePolicy } from './disclosure.js';
import { posix } from 'node:path';
import { validateServiceWorkspace, type ServiceWorkspace } from './backend/workspace.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { pathsOverlap } from './workspace.js';
import { checkPath, manifest, workspaceMarkerKind, workspaceMarkers } from './workspace-markers.js';

const kinds = ['api', 'react', 'browser', 'service', 'package'] as const;
export interface MixedApp {
  id: string;
  root: string;
  kind: (typeof kinds)[number];
  databaseRef?: string;
  storageMappings?: { operation: string; provider: string; databaseRef: string }[];
  owner?: string;
  contractVersion?: string;
  dependsOn?: string[];
  mount?: string;
  editor?: { label?: string; color?: string };
}

export interface MixedWorkspace {
  version: 3;
  apps: MixedApp[];
}

function identifier(id: unknown) {
  return typeof id === 'string' && id.length <= 64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id);
}

export async function visibleMixedApps(
  fs: SrijikaProjectFileSystem,
  apps: readonly Pick<MixedApp, 'root' | 'id'>[],
) {
  const parent = await disclosurePolicy(fs.root);
  const visible = new Map<string, DisclosurePolicy>();
  for (const { id, root } of apps) {
    if (!parent.allowsPath(root) || !parent.allowsText(id)) continue;
    const child = await disclosurePolicy(fs.resolve(root));
    if (child.allowsText(id) && child.allowsText(root)) visible.set(id, child);
  }
  return visible;
}

export function mixedId(root: string) {
  const name = root
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (identifier(name)) return name;
  const suffix = createHash('sha256').update(root).digest('hex').slice(0, 10);
  const prefix = name.slice(0, 48).replace(/-$/, '');
  return prefix ? 'app-' + prefix + '-' + suffix : 'app-' + suffix;
}

function keys(entry: unknown, allowed: string[]) {
  if (
    !entry ||
    typeof entry !== 'object' ||
    Array.isArray(entry) ||
    Object.keys(entry).some((k) => !allowed.includes(k))
  )
    throw new Error(
      'Unexpected mixed workspace fields. Keep settings and credentials in the owning project.',
    );
}

function verifyEntry(app: MixedApp) {
  keys(app, [
    'id',
    'kind',
    'root',
    'databaseRef',
    'storageMappings',
    'mount',
    'editor',
    'owner',
    'contractVersion',
    'dependsOn',
  ]);
  if (!identifier(app.id) || !kinds.includes(app.kind))
    throw new Error('Invalid mixed workspace ID or kind.');
  if (typeof app.root !== 'string') throw new Error('Invalid mixed workspace root.');
  checkPath(app.root);
  if (app.root.split('/').length > 12) throw new Error('Mixed roots are limited to 12 levels.');
  if (
    app.root
      .split('/')
      .some(
        (p) =>
          !p ||
          p === '.' ||
          p === '..' ||
          /^(?:\.env(?:\..*)?|\.ssh|credentials(?:\..*)?)$/i.test(p) ||
          /[. ]$|[<>"|?*]/.test(p) ||
          SRIJIKA_IGNORED_PROJECT_DIRECTORIES.has(p.toLowerCase()),
      )
  )
    throw new Error('Use a normalized, non-ignored relative root for each mixed workspace entry.');
  if (
    app.databaseRef !== undefined &&
    (!['api', 'service'].includes(app.kind) || !identifier(app.databaseRef))
  )
    throw new Error('Use a short database reference ID on a service or API only.');
  if (app.storageMappings !== undefined) {
    const mappings = app.storageMappings;
    if (!['api', 'service'].includes(app.kind) || !Array.isArray(mappings) || mappings.length > 256)
      throw new Error('Declare up to 256 external storage mappings on an API or service.');
    const seen = new Set<string>();
    const providers = new Map<string, string>();
    for (const mapping of mappings) {
      keys(mapping, ['operation', 'provider', 'databaseRef']);
      const { operation, provider, databaseRef } = mapping;
      if (
        typeof operation !== 'string' ||
        !/^[a-z][a-z0-9_]{0,62}\.[a-z][a-z0-9-]{0,127}$/u.test(operation) ||
        !identifier(provider) ||
        !identifier(databaseRef) ||
        databaseRef === app.databaseRef ||
        (providers.has(databaseRef) && providers.get(databaseRef) !== provider) ||
        seen.has(operation + '/' + databaseRef)
      )
        throw new Error('Use a unique action and external database ID with one provider per ID.');
      providers.set(databaseRef, provider);
      seen.add(operation + '/' + databaseRef);
    }
  }
  if (
    app.mount !== undefined &&
    (typeof app.mount !== 'string' ||
      app.mount.length > 256 ||
      !/^\/(?:[\w-]+(?:\/[\w-]+)*)?\/?$/.test(app.mount) ||
      app.mount.startsWith('//'))
  )
    throw new Error('Use a local URL path for mount.');
  if (app.owner !== undefined && !identifier(app.owner))
    throw new Error('Use a short team ID for the application owner.');
  if (
    app.contractVersion !== undefined &&
    (!['api', 'service'].includes(app.kind) ||
      typeof app.contractVersion !== 'string' ||
      !/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(app.contractVersion))
  )
    throw new Error('Use a major.minor.patch contract version on an API or service.');
  if (
    app.dependsOn !== undefined &&
    (!Array.isArray(app.dependsOn) ||
      app.dependsOn.length > 127 ||
      !app.dependsOn.every(identifier) ||
      new Set(app.dependsOn).size !== app.dependsOn.length)
  )
    throw new Error('Declare a unique list of workspace dependency IDs.');
  if (app.editor !== undefined) {
    keys(app.editor, ['label', 'color']);
    const { label, color } = app.editor;
    if (
      (label !== undefined &&
        (typeof label !== 'string' || !/^[\p{L}\p{M}\p{N} ._-]{1,64}$/u.test(label))) ||
      (color !== undefined && (typeof color !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(color)))
    )
      throw new Error('Use a short editor label and a six-digit hex color.');
  }
}

export function parseMixedWorkspace(source: string): MixedWorkspace {
  if (Buffer.byteLength(source) > 256 * 1024) throw new Error('Mixed workspace exceeds 256 KiB.');
  let data: MixedWorkspace;
  try {
    data = JSON.parse(source) as MixedWorkspace;
  } catch {
    throw new Error('Invalid mixed workspace JSON.');
  }
  keys(data, ['version', 'apps']);
  if (
    data.version !== 3 ||
    !Array.isArray(data.apps) ||
    !data.apps.length ||
    data.apps.length > 128
  )
    throw new Error('A version 3 workspace requires 1 to 128 roots.');
  const ids = new Set<string>();
  const roots: string[] = [];
  for (const app of data.apps) {
    verifyEntry(app);
    if (ids.has(app.id) || roots.some((r) => pathsOverlap(app.root, r)))
      throw new Error('Mixed workspace IDs must be unique and roots must be disjoint.');
    ids.add(app.id);
    roots.push(app.root);
  }
  for (const app of data.apps) {
    for (const id of app.dependsOn ?? [])
      if (id === app.id || !ids.has(id))
        throw new Error('Unknown or self dependency on ' + app.id + '.');
  }
  return data;
}

async function mixedServiceMembers(fs: SrijikaProjectFileSystem, root: string) {
  let data: ServiceWorkspace;
  const { source } = await fs.readText(root + '/' + manifest, 256 * 1024);
  try {
    data = JSON.parse(source) as ServiceWorkspace;
  } catch {
    throw new Error('Invalid nested service manifest.');
  }
  validateServiceWorkspace(data);
  for (const app of data.apps)
    await fs.inspectRegularFile(posix.join(root, app.root, 'package.json'));
  return data.apps.map(({ id, kind, root }) => ({ id, kind, root }));
}

export const mixedPackageMarkers = [
  'package.json',
  'Cargo.toml',
  'go.mod',
  'pyproject.toml',
] as const;

async function packageRoot(fs: SrijikaProjectFileSystem, root: string) {
  for (const name of mixedPackageMarkers)
    if (await fs.isRegularFile(root + '/' + name)) return true;
  return false;
}

export async function validateMixedWorkspace(
  fs: SrijikaProjectFileSystem,
  registry: MixedWorkspace,
) {
  const checked = parseMixedWorkspace(JSON.stringify(registry));
  const members = new Map<string, Awaited<ReturnType<typeof mixedServiceMembers>>>();
  const parents = new Set<string>();
  for (const [kind, marker] of workspaceMarkers) {
    if (kind !== 'workspace' && (await fs.isRegularFile(marker)))
      throw new Error('Adopt a mixed workspace at a parent without a project marker.');
  }
  for (const { id, root, kind } of checked.apps) {
    await fs.inspectDirectory(root);
    for (let parent = posix.dirname(root); parent !== '.'; parent = posix.dirname(parent)) {
      if (parents.has(parent)) break;
      parents.add(parent);
      if (await workspaceMarkerKind(fs, parent))
        throw new Error(
          'A mixed entry crosses an existing project boundary. Register the owning root.',
        );
    }
    const actual = await workspaceMarkerKind(fs, root);
    if (kind === 'service' && actual === 'workspace') {
      members.set(id, await mixedServiceMembers(fs, root));
      continue;
    }
    if (kind === 'package' && !actual && (await packageRoot(fs, root))) continue;
    if (kind !== actual) throw new Error('Check the mixed workspace marker for ' + id + '.');
  }
  return members;
}
