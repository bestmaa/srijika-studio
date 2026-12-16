import { posix } from 'node:path';
import ts from 'typescript';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { ImportTarget } from './analyzer.js';

type Aliases = Readonly<Record<string, readonly string[]>>;

export interface TypeScriptAnalysisOptions {
  baseUrl?: string;
  paths?: Aliases;
  allowExternalFallback?: (specifier: string, path: string) => boolean;
  // Undefined means external, null allows a TS-only #alias, [] marks an unsupported local package.
  packageTargets?: (specifier: string) => readonly string[] | null | undefined;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Read only the local options. Never resolve extends, project references or installed packages.
export async function readTypeScriptOptions(
  fs: SrijikaProjectFileSystem,
  mode: 'backend' | 'architecture' = 'backend',
): Promise<TypeScriptAnalysisOptions> {
  let file = 'tsconfig.json';
  if (!(await fs.isRegularFile(file))) {
    if (mode !== 'architecture' || !(await fs.isRegularFile('jsconfig.json'))) return {};
    file = 'jsconfig.json';
  }
  const { source } = await fs.readText(file, 256 * 1024);
  const parsed = ts.parseConfigFileTextToJson(file, source);
  const config: unknown = parsed.config;
  if (parsed.error || !object(config)) throw new Error('Expected a JSONC object in ' + file + '.');
  if (mode === 'architecture' && Object.hasOwn(config, 'extends'))
    throw new Error(
      'Inherited settings via extends are unsupported. Declare aliases directly in ' + file + '.',
    );
  const options = config['compilerOptions'];
  if (options === undefined) return {};
  if (!object(options)) throw new Error('Expected ' + file + ' compilerOptions to be an object.');
  const baseUrl = options['baseUrl'];
  if (baseUrl !== undefined && typeof baseUrl !== 'string')
    throw new Error('Expected ' + file + ' compilerOptions.baseUrl to be a string.');
  const paths = options['paths'];
  if (paths !== undefined) checkPaths(paths, file);
  return {
    ...(baseUrl !== undefined && { baseUrl }),
    ...(paths !== undefined && { paths }),
  };
}

function checkPaths(paths: unknown, file: string): asserts paths is Aliases {
  if (!object(paths))
    throw new Error('Expected ' + file + ' compilerOptions.paths to be an object.');
  const entries = Object.entries(paths);
  if (entries.length > 256) throw new Error('Too many path aliases in ' + file + '.');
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
      throw new Error('Invalid path alias in ' + file + ': ' + pattern);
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

const extensions = ['.ts', '.js', '.mts', '.mjs', '.cts', '.cjs', '.tsx', '.jsx'];

function sourceCandidates(path: string) {
  const extension = posix.extname(path);
  const stem = path.slice(0, -extension.length);
  if (extension === '.js') return [path, stem + '.ts', stem + '.tsx', stem + '.jsx'];
  if (extension === '.mjs') return [path, stem + '.mts'];
  if (extension === '.cjs') return [path, stem + '.cts'];
  if (extension === '.jsx') return [path, stem + '.tsx'];
  if (extensions.includes(extension)) return [path];
  return [path, ...extensions.flatMap((ext) => [path + ext, path + '/index' + ext])];
}

function localTargets(candidates: readonly string[], paths: ReadonlySet<string>): ImportTarget {
  const matches = new Set<string>();
  const missing = new Set<string>();
  for (const path of candidates) {
    const found = sourceCandidates(path).filter((choice) => paths.has(choice));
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
    const packages = options.packageTargets?.(name);
    const candidates: string[] = [];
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
      const wildcard = prefix === '' && suffix === '';
      // A package import's leading # names the module, not a URL fragment.
      const value =
        options.allowExternalFallback && wildcard && capture.startsWith('#')
          ? '%23' + capture.slice(1)
          : capture;
      for (const target of targets) {
        const path = normalize(base, modulePath(target.replace('*', () => value)));
        if (
          wildcard &&
          packages === undefined &&
          options.allowExternalFallback?.(name, path) &&
          !sourceCandidates(path).some((choice) => paths.has(choice))
        )
          continue;
        candidates.push(path);
      }
      break;
    }
    if (packages?.length === 0) return { kind: 'unresolved', candidates };
    if (options.baseUrl !== undefined && !candidates.length) {
      const baseTarget = normalize(base, name);
      if (sourceCandidates(baseTarget).some((choice) => paths.has(choice)))
        candidates.push(baseTarget);
    }
    if (packages) candidates.push(...packages);
    if (candidates.length || packages === null) return localTargets(candidates, paths);
    if (name.startsWith('src/')) return localTargets([normalize('.', name)], paths);
    return { kind: 'external' };
  };
}
