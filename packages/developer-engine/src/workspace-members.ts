import { parse } from 'smol-toml';
import { load, CORE_SCHEMA, type LoadOptions } from 'js-yaml';
import { rustWorkspace } from './backend/rust-manifest.js';
import { SRIJIKA_IGNORED_PROJECT_DIRECTORIES } from './project-filesystem.js';
import { checkPath } from './workspace-markers.js';

function object(value: unknown, file: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected a workspace object in ' + file + '.');
  return value as Record<string, unknown>;
}

function javascript(source: string): unknown {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('Invalid JSON in package.json.');
  }
  const value = object(data, 'package.json')['workspaces'];
  if (value === undefined || Array.isArray(value)) return value;
  const packages = object(value, 'workspaces')['packages'];
  if (!Array.isArray(packages)) throw new Error('Expected workspaces.packages in package.json.');
  return packages;
}

function pnpm(source: string): unknown {
  // No aliases, merge keys, tagged objects or recursive structures.
  if (Buffer.byteLength(source) > 65536) throw new Error('pnpm-workspace.yaml exceeds 64 KiB.');
  const options: LoadOptions & { maxDepth: number } = {
    schema: CORE_SCHEMA,
    maxDepth: 32,
    listener(event, state) {
      if (event === 'close' && (('anchor' in state && state.anchor) || state.result === '<<'))
        throw new Error('YAML anchors and merges are unsupported.');
    },
  };
  let data: unknown;
  try {
    data = load(source, options);
  } catch {
    throw new Error(
      'Invalid pnpm-workspace.yaml. Use plain package lists without aliases or merges.',
    );
  }
  const packages = object(data, 'pnpm-workspace.yaml')['packages'];
  if (packages !== undefined && !Array.isArray(packages))
    throw new Error('Expected packages in pnpm-workspace.yaml.');
  return packages;
}

// Match paths only against entries from the bounded scan. Metadata never opens files.
function pattern(value: string) {
  const path = value.replace(/^\.\//u, '').replace(/\/$/u, '');
  checkPath(path);
  const parts = path.split('/');
  if (
    value.startsWith('/') ||
    parts.length > 12 ||
    parts.some(
      (segment, index) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        SRIJIKA_IGNORED_PROJECT_DIRECTORIES.has(segment) ||
        (segment !== '*' &&
          !(segment === '**' && index === parts.length - 1) &&
          !/^[\w.@-]+$/u.test(segment)),
    )
  )
    throw new Error(
      'Unsafe or unsupported workspace member. Use relative paths, * segments or a final **.',
    );
  return {
    path,
    matches: (root: string[]) =>
      (parts.at(-1) === '**' ? root.length >= parts.length - 1 : root.length === parts.length) &&
      parts.every((part, i) => part === '**' || part === '*' || part === root[i]),
  };
}

function group(marker: string, entries: unknown, excluded: string[] = []) {
  if (
    !Array.isArray(entries) ||
    entries.length + excluded.length > 128 ||
    !entries.every((entry): entry is string => typeof entry === 'string')
  )
    throw new Error('Expected at most 128 workspace member patterns.');
  const included = entries.filter((e) => !e.startsWith('!')).map(pattern);
  const ignored = [
    ...excluded,
    ...entries.filter((e) => e.startsWith('!')).map((e) => e.slice(1)),
  ].map(pattern);
  const skipped = (root: string[]) => ignored.some((p) => p.matches(root));
  return {
    marker,
    required: new Set(
      included
        .filter((p) => !p.path.includes('*') && !skipped(p.path.split('/')))
        .map((p) => p.path),
    ),
    matches: (root: string[]) => included.some((p) => p.matches(root)) && !skipped(root),
  };
}

export function workspaceMembers(pkg?: string, yaml?: string, cargo?: string) {
  const groups = [];
  const packages =
    (yaml === undefined ? undefined : pnpm(yaml)) ??
    (pkg === undefined ? undefined : javascript(pkg));
  if (packages !== undefined) groups.push(group('package.json', packages));
  if (cargo !== undefined) {
    let data;
    try {
      data = parse(cargo, { maxDepth: 32, unsafeKeyBehaviour: 'throw' });
    } catch {
      throw new Error('Invalid or unsupported TOML in Cargo.toml.');
    }
    const { members, exclude } = rustWorkspace(data);
    groups.push(group('Cargo.toml', members, exclude));
  }
  return groups;
}
