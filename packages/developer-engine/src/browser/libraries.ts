import { posix } from 'node:path';
import { starterProfile, templateName } from './presets.js';

export interface BrowserProfile {
  vendor: Map<string, string>;
  grid: boolean;
  gridVersion?: 2;
  checkJs: boolean;
  bundled: boolean;
  source?: string;
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function parseProfile(source: string): BrowserProfile {
  const raw: unknown = JSON.parse(source);
  if (!record(raw) || raw['version'] !== 1)
    throw new Error('Expected browser configuration version 1.');
  // Early preview projects stored only the starter name. Expand it without rewriting files.
  const config: Record<string, unknown> =
    raw['template'] === undefined
      ? raw
      : { ...starterProfile(templateName(raw['template'])), ...raw };
  if (
    config['levels'] !== undefined &&
    config['levels'] !== 'grid-v1' &&
    config['levels'] !== 'grid-v2'
  )
    throw new Error('Unknown level format.');
  const vendor = new Map<string, string>();
  const files = config['vendor'] ?? {};
  if (!record(files)) throw new Error('Expected vendor paths and digests.');
  for (const [path, digest] of Object.entries(files)) {
    if (
      !/^public\/vendor\/(?:[\w@-]+\/)*[\w@.-]+\.m?js$/.test(path) ||
      typeof digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(digest)
    )
      throw new Error('Expected a public/vendor JavaScript path and SHA-256 digest.');
    vendor.set(path, digest);
  }
  for (const name of ['checkJs', 'bundle'])
    if (config[name] !== undefined && typeof config[name] !== 'boolean')
      throw new Error('Expected a boolean for ' + name + '.');
  return {
    vendor,
    grid: config['levels'] === 'grid-v1' || config['levels'] === 'grid-v2',
    ...(config['levels'] === 'grid-v2' && { gridVersion: 2 as const }),
    checkJs: config['checkJs'] === true,
    bundled: config['bundle'] === true,
  };
}

const importMapTag = /<script\b[^>]*\btype\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
export const withoutMaps = (html: string) => html.replace(importMapTag, '');

export function libraries(files: Map<string, string>) {
  const packages = new Set<string>();
  const pkg: unknown = JSON.parse(files.get('package.json') ?? '{}');
  if (!record(pkg)) throw new Error('Invalid package.json');
  for (const key of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    const deps = pkg[key];
    if (record(deps)) for (const name of Object.keys(deps)) packages.add(name);
  }
  const maps = new Map<string, string>();
  for (const match of (files.get('public/index.html') ?? '').matchAll(importMapTag)) {
    const map: unknown = JSON.parse(match[1] ?? '');
    if (!record(map) || !record(map['imports']))
      throw new Error('Expected an imports object in the import map.');
    for (const [key, target] of Object.entries(map['imports'])) {
      if (
        !key ||
        typeof target !== 'string' ||
        !/^(?:\.\/|https:\/\/)/.test(target) ||
        key.endsWith('/') !== target.endsWith('/')
      )
        throw new Error('Invalid import map target for ' + key);
      maps.set(key, target);
    }
  }
  const prefixes = [...maps.keys()]
    .filter((k) => k.endsWith('/'))
    .sort((a, b) => b.length - a.length);
  return (id: string, from: string) => {
    if (/^\.\.?\//.test(id)) return posix.join(posix.dirname(from), id);
    if (/^https:\/\//.test(id)) return id;
    const match = maps.has(id) ? id : prefixes.find((key) => id.startsWith(key));
    if (match) {
      const path = maps.get(match) + id.slice(match.length);
      return path.startsWith('./') ? posix.join('public', path) : path;
    }
    const name = id
      .split('/')
      .slice(0, id.startsWith('@') ? 2 : 1)
      .join('/');
    if (packages.has(name) && !id.split('/').includes('..')) return 'npm:' + id;
    return undefined;
  };
}
