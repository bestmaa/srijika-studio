import { posix } from 'node:path';
import ts from 'typescript';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { ImportTarget } from './analyzer.js';

type Aliases = Readonly<Record<string, readonly string[]>>;

export interface TypeScriptAnalysisOptions {
  baseUrl?: string;
  paths?: Aliases;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Read only the local options. Never resolve extends, project references or installed packages.
export async function readTypeScriptOptions(
  fs: SrijikaProjectFileSystem,
): Promise<TypeScriptAnalysisOptions> {
  const file = 'tsconfig.json';
  if (!(await fs.isRegularFile(file))) return {};
  const { source } = await fs.readText(file, 256 * 1024);
  const parsed = ts.parseConfigFileTextToJson(file, source);
  const config: unknown = parsed.config;
  if (parsed.error || !object(config)) throw new Error('Expected a JSONC object in tsconfig.json.');
  const options = config['compilerOptions'];
  if (options === undefined) return {};
  if (!object(options)) throw new Error('Expected tsconfig.json compilerOptions to be an object.');
  const baseUrl = options['baseUrl'];
  if (baseUrl !== undefined && typeof baseUrl !== 'string')
    throw new Error('Expected tsconfig.json compilerOptions.baseUrl to be a string.');
  const paths = options['paths'];
  if (paths !== undefined) checkPaths(paths);
  return {
    ...(baseUrl !== undefined && { baseUrl }),
    ...(paths !== undefined && { paths }),
  };
}

function checkPaths(paths: unknown): asserts paths is Aliases {
  if (!object(paths))
    throw new Error('Expected tsconfig.json compilerOptions.paths to be an object.');
  const entries = Object.entries(paths);
  if (entries.length > 256) throw new Error('Too many path aliases in tsconfig.json.');
  const valid = (value: unknown) =>
    typeof value === 'string' &&
    value.length > 0 &&
    !value.includes('\0') &&
    value.split('*').length <= 2;
  for (const [pattern, targets] of entries) {
    if (
      !valid(pattern) ||
      !Array.isArray(targets) ||
      !targets.length ||
      targets.length > 64 ||
      !targets.every(valid)
    )
      throw new Error('Invalid path alias in tsconfig.json: ' + pattern);
  }
}

function parseAliases(options: TypeScriptAnalysisOptions) {
  return Object.entries(options.paths ?? {})
    .map(([pattern, targets]) => {
      const [prefix = '', suffix] = pattern.split('*');
      return { prefix, suffix, targets };
    })
    .sort(
      (a, b) =>
        Number(a.suffix !== undefined) - Number(b.suffix !== undefined) ||
        b.prefix.length - a.prefix.length,
    );
}

const absolute = /^(?:\/|[A-Za-z]:|file:)/iu;

function normalize(base: string, name: string) {
  const path = name.replaceAll('\\', '/');
  const combined = absolute.test(path) ? path : posix.join(base, path);
  const outside = absolute.test(combined) && !combined.startsWith('/');
  return posix.normalize(outside ? '/' + combined : combined).replace(/\/$/u, '') || '/';
}

function localTargets(candidates: string[], paths: ReadonlySet<string>): ImportTarget {
  const matches = new Set<string>();
  const missing = new Set<string>();
  for (const path of candidates) {
    const choices = [path];
    if (path.endsWith('.js')) choices.push(path.slice(0, -3) + '.ts');
    else if (!/\.[cm]?[jt]sx?$/u.test(path)) choices.push(path + '.ts', path + '/index.ts');
    const found = choices.filter((choice) => paths.has(choice));
    if (!found.length) missing.add(path);
    for (const choice of found) matches.add(choice);
  }
  if (!matches.size) return { kind: 'unresolved', candidates: [...missing] };
  // An unindexed module can still be chosen by a host before an indexed fallback.
  if (matches.size > 1 || missing.size)
    return { kind: 'ambiguous', candidates: [...matches, ...missing] };
  return { kind: 'local', path: [...matches][0]! };
}

function modulePath(specifier: string) {
  const path = specifier.replace(/[?#].*$/u, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function typeScriptResolver(options: TypeScriptAnalysisOptions) {
  const aliases = parseAliases(options);
  const base = options.baseUrl?.replaceAll('\\', '/') ?? '.';
  return (file: string, specifier: string, paths: ReadonlySet<string>): ImportTarget => {
    const name = specifier.replaceAll('\\', '/');
    if (name.startsWith('.') || absolute.test(name))
      return localTargets([normalize(posix.dirname(file), modulePath(name))], paths);
    for (const { prefix, suffix, targets } of aliases) {
      if (
        suffix === undefined
          ? name !== prefix
          : !name.startsWith(prefix) ||
            !name.endsWith(suffix) ||
            name.length < prefix.length + suffix.length
      )
        continue;
      const capture = name.slice(prefix.length, name.length - (suffix?.length ?? 0));
      return localTargets(
        targets.map((target) =>
          normalize(
            base,
            target.replace('*', () => capture),
          ),
        ),
        paths,
      );
    }
    if (options.baseUrl !== undefined) {
      const resolved = localTargets([normalize(base, name)], paths);
      if (resolved.kind !== 'unresolved') return resolved;
    }
    if (name.startsWith('src/')) return localTargets([normalize('.', name)], paths);
    return { kind: 'external' };
  };
}
