import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { SourceLocation } from './model.js';
import type { BackendTarget } from './binding-plan.js';
import {
  encode,
  hash,
  limit,
  manifestName,
  validatePaths,
  type GeneratedBackendFile,
  type GenerationManifest,
  type GenerationChange,
  type GenerationPlan,
} from './generation-model.js';

const digest = Type.String({ pattern: '^[a-f0-9]{64}$' });
const saved = Type.Object(
  {
    version: Type.Literal(1),
    generator: Type.String(),
    target: Type.String(),
    revision: digest,
    files: Type.Array(
      Type.Object({ path: Type.String(), hash: digest, sources: Type.Array(Type.String()) }),
      { maxItems: 2048 },
    ),
    locations: Type.Object({}),
    checksum: digest,
  },
  { additionalProperties: false },
);

function owned(source: string, generator: string) {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error('Invalid generation manifest.');
  }
  if (!Value.Check(saved, value) || value.generator !== generator)
    throw new Error('Invalid generation manifest or output owner.');
  const { checksum, ...prev } = value;
  if (hash(encode(prev)) !== checksum || encode(value) !== source)
    throw new Error('Generation manifest changed. Review local edits before applying.');
  validatePaths(prev.files.map((file) => file.path));
  return new Map(prev.files.map((file) => [file.path, file.hash]));
}

function requireArray(value: unknown) {
  if (!Array.isArray(value))
    throw new Error('Expected an array of generated files or source references.');
}

export function renderFiles(
  generator: string,
  target: BackendTarget,
  revision: string,
  locations: Record<string, SourceLocation>,
  output: readonly GeneratedBackendFile[],
) {
  requireArray(output);
  const files = new Map<string, string>();
  const referenced = new Set<string>();
  const entries: GenerationManifest['files'] = [];
  validatePaths(output.map((file) => file.path));
  let bytes = 0;
  for (const { path, content, sources } of [...output].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )) {
    if (
      typeof content !== 'string' ||
      content.startsWith('\uFEFF') ||
      content.includes('\0') ||
      Buffer.from(content).toString() !== content
    )
      throw new Error('Expected UTF-8 text without a byte order mark in ' + path);
    const size = Buffer.byteLength(content);
    bytes += size;
    if (size > limit || bytes > 16 * limit)
      throw new Error('Generated file size exceeds the output limit.');
    requireArray(sources);
    if (
      sources.length === 0 ||
      sources.some((s) => typeof s !== 'string' || !Object.hasOwn(locations, s))
    )
      throw new Error('Unknown or missing source reference for ' + path);
    for (const id of sources) referenced.add(id);
    entries.push({ path, hash: hash(content), sources: [...new Set<string>(sources)].sort() });
    files.set(path, content);
  }
  const meta = {
    version: 1 as const,
    generator,
    target,
    revision,
    files: entries,
    locations: Object.fromEntries([...referenced].sort().map((id) => [id, locations[id]!])),
  };
  const manifest: GenerationManifest = { ...meta, checksum: hash(encode(meta)) };
  const encoded = encode(manifest);
  if (Buffer.byteLength(encoded) > 4 * limit) throw new Error('Generation manifest exceeds 4 MiB.');
  files.set(manifestName, encoded);
  return { manifest, files };
}

export async function snapshot(fs: SrijikaProjectFileSystem, directory: string, id: string) {
  const current = new Map<string, string>();
  const recorded = new Map<string, string>();
  let bytes = 0;
  let directories = 0;
  async function walk(prefix: string, depth: number) {
    if (depth > 16 || ++directories > 4096) throw new Error('Too many output directories.');
    const entries = await fs.readDirectory(directory + '/' + prefix, {
      allowMissing: depth === 1,
      maximumEntries: 4096,
    });
    if (depth > 1 && !entries.length)
      throw new Error('Untracked empty output directory: ' + prefix);
    for (const entry of entries) {
      if (entry.name.includes('\\')) throw new Error('Invalid output file name.');
      const path = prefix + entry.name;
      if (entry.isDirectory()) {
        await walk(path + '/', depth + 1);
        continue;
      }
      if (current.size >= 2049) throw new Error('Too many output files.');
      const name = directory + '/' + path;
      const info = await fs.inspectRegularFile(name);
      if (info.nlink > 1) throw new Error('Refusing linked output file: ' + path);
      const { source, size } = await fs.readText(
        name,
        path === manifestName ? 4 * limit : id === 'summary' ? 16 * limit : limit,
      );
      if (Buffer.byteLength(source) !== size)
        throw new Error('Unexpected byte order mark in ' + path);
      current.set(path, hash(source));
      if (path === manifestName) {
        for (const [key, digest] of owned(source, id)) recorded.set(key, digest);
        recorded.set(path, hash(source));
      } else bytes += size;
      if (bytes > 16 * limit) throw new Error('Existing output exceeds the size limit.');
    }
  }
  await walk('', 1);
  return { current, recorded };
}

export async function reviewGeneration(
  fs: SrijikaProjectFileSystem,
  manifest: GenerationManifest,
  files: ReadonlyMap<string, string>,
): Promise<GenerationPlan> {
  const directory = '.srijika/generated/backend/' + manifest.generator;
  const { current, recorded } = await snapshot(fs, directory, manifest.generator);
  const paths = [...new Set([...recorded.keys(), ...current.keys(), ...files.keys()])].sort();
  const changes: GenerationChange[] = paths.map((path) => {
    const expected = recorded.get(path),
      actual = current.get(path);
    if (expected !== actual) {
      const reason =
        expected === undefined
          ? 'Untracked file'
          : actual === undefined
            ? 'Tracked file is missing'
            : 'Local edits';
      return { path, kind: 'conflict', reason };
    }
    if (!files.has(path)) return { path, kind: 'remove' };
    if (!actual) return { path, kind: 'create' };
    return { path, kind: actual === hash(files.get(path)!) ? 'unchanged' : 'update' };
  });
  const planId = hash(
    encode([directory, manifest.checksum, paths.map((path) => [path, current.get(path)])]),
  );
  return { directory, manifest, changes, planId };
}
