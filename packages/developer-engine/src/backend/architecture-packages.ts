import { isBuiltin } from 'node:module';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { readTypeScriptOptions, type TypeScriptAnalysisOptions } from './typescript-resolution.js';

type Manifest = Record<string, unknown>;

function object(value: unknown): value is Manifest {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

async function readManifest(fs: SrijikaProjectFileSystem): Promise<Manifest> {
  if (!(await fs.isRegularFile('package.json'))) return {};
  const { source } = await fs.readText('package.json', 256 * 1024);
  let manifest: unknown;
  try {
    manifest = JSON.parse(source);
  } catch {
    throw new Error('Expected valid JSON in package.json.');
  }
  if (!object(manifest)) throw new Error('Expected a JSON object in package.json.');
  return manifest;
}

function subpaths(map: unknown, field: 'imports' | 'exports') {
  if (!object(map)) throw new Error('Expected an object for package.json ' + field + '.');
  const keys = Object.keys(map);
  if (keys.length > 256) throw new Error('Too many package.json ' + field + ' entries.');
  const patterns: { prefix: string; suffix: string; target: unknown }[] = [];
  for (const key of keys) {
    const [prefix = '', suffix, extra] = key.split('*');
    const valid = field === 'imports' ? /^#[^/]/u.test(key) : key === '.' || key.startsWith('./');
    if (!valid || extra !== undefined) throw new Error('Invalid package.json ' + field + ' key.');
    if (suffix !== undefined) patterns.push({ prefix, suffix, target: map[key] });
  }
  patterns.sort((a, b) => b.prefix.length - a.prefix.length || b.suffix.length - a.suffix.length);
  return (key: string) => {
    if (Object.hasOwn(map, key)) return { target: map[key], capture: '' };
    for (const { prefix, suffix, target } of patterns) {
      if (
        key.startsWith(prefix) &&
        key.endsWith(suffix) &&
        key.length > prefix.length + suffix.length
      )
        return { target, capture: key.slice(prefix.length, key.length - suffix.length) };
    }
  };
}

function packageDependencies(manifest: Manifest) {
  const declared = new Set<string>();
  const dependencies = new Map<string, string>();
  for (const field of [
    'dependencies',
    'optionalDependencies',
    'devDependencies',
    'peerDependencies',
  ]) {
    const entries = manifest[field];
    if (entries === undefined) continue;
    if (!object(entries)) throw new Error('Expected an object for package.json ' + field + '.');
    for (const [name, version] of Object.entries(entries)) {
      if (typeof version !== 'string') throw new Error('Expected package.json dependency strings.');
      declared.add(name);
      const spec = version.trim().replaceAll('\\', '/');
      if (!/^(?:file:|link:|portal:|workspace:|git\+file:|[A-Za-z]:|\.{1,2}\/|~\/|\/)/iu.test(spec))
        continue;
      // A packed dependency beside the root manifest is external to the source tree.
      if (/^file:(?:\.\/)?[a-z0-9@._-]+\.(?:tgz|tar\.gz)$/iu.test(spec)) continue;
      const previous = dependencies.get(name);
      dependencies.set(name, previous && previous !== spec ? 'unsupported' : spec);
    }
  }
  return { dependencies, declared };
}

function packageResolver(manifest: Manifest) {
  const imports = subpaths(manifest['imports'] ?? {}, 'imports');
  const entry = manifest['exports'];
  const exports = subpaths(
    object(entry) && Object.keys(entry).some((key) => key.startsWith('.')) ? entry : { '.': entry },
    'exports',
  );
  const { dependencies, declared } = packageDependencies(manifest);

  function allowExternalFallback(name: string, path: string) {
    const parts = name.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..')) return false;
    const dependency = parts.slice(0, name.startsWith('@') ? 2 : 1).join('/');
    // An unindexed target inside an owner or outside the source root still needs a diagnostic.
    const projectSearch = path.startsWith('src/') && !/^src\/(?:features|shared)\//u.test(path);
    return (
      (isBuiltin(name) || name.startsWith('#') || declared.has(dependency)) &&
      ((path === name && !path.startsWith('src/')) || projectSearch)
    );
  }

  function packageTargets(specifier: string) {
    const candidates = new Set<string>();
    let external = false;
    let unsupported = false;
    let remaining = 256;

    function local(target: string) {
      const path = target.replace(/^\.\//u, '').replace(/\/$/u, '');
      if (
        !/^src(?:\/|$)/u.test(path) ||
        /[\\%?#*:\0]/u.test(path) ||
        path
          .split('/')
          .some((part) => !part || part === '.' || part === '..' || part === 'node_modules')
      )
        unsupported = true;
      else candidates.add(path);
    }

    // Inspect every conditional branch and array fallback, irrespective of the current host.
    function visit(value: unknown, capture: string, isImport: boolean, depth: number) {
      if (unsupported || value === null) return;
      if (--remaining < 0 || depth > 12) {
        unsupported = true;
        return;
      }
      if (Array.isArray(value) || object(value)) {
        const children: unknown[] = Object.values(value);
        if (children.length > remaining) unsupported = true;
        else for (const target of children) visit(target, capture, isImport, depth + 1);
        return;
      }
      if (
        typeof value !== 'string' ||
        !value ||
        value.length + (value.split('*').length - 1) * capture.length > 4096
      ) {
        unsupported = true;
        return;
      }
      const target = value.replaceAll('*', () => capture);
      if (target.startsWith('./')) local(target);
      else if (isImport && !/^(?:[./\\]|[A-Za-z]:|file:|link:|workspace:|portal:)/iu.test(target))
        resolve(target, depth + 1);
      else unsupported = true;
    }

    function resolve(name: string, depth: number) {
      if (name.startsWith('#')) {
        const alias = imports(name);
        if (alias) visit(alias.target, alias.capture, true, depth);
        else unsupported = true;
        return;
      }
      const parts = name.split('/');
      const dependency = parts.splice(0, name.startsWith('@') ? 2 : 1).join('/');
      const path = parts.join('/');
      if (dependency === manifest['name']) {
        if (entry === undefined) local('src/' + (path || 'index'));
        else {
          const exported = exports(path ? './' + path : '.');
          if (exported) visit(exported.target, exported.capture, false, depth);
          else unsupported = true;
        }
        return;
      }
      const version = dependencies.get(dependency);
      if (!version) external = true;
      else if (/^(file|link):/iu.test(version))
        local(version.slice(5).replace(/\/$/u, '') + (path ? '/' + path : ''));
      else unsupported = true;
    }

    if (specifier.startsWith('#') && !imports(specifier)) return null;
    resolve(specifier, 0);
    if (unsupported) return [];
    return candidates.size ? [...candidates] : external ? undefined : [];
  }
  return { packageTargets, allowExternalFallback };
}

export async function readArchitectureOptions(
  fs: SrijikaProjectFileSystem,
): Promise<TypeScriptAnalysisOptions> {
  const [options, manifest] = await Promise.all([
    readTypeScriptOptions(fs, 'architecture'),
    readManifest(fs),
  ]);
  return { ...options, ...packageResolver(manifest) };
}
