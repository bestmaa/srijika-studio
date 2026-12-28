/** Presentation metadata only. A preview must never load a package or run its code. */
export interface SrijikaLibraryAdapter {
  readonly moduleSpecifier: string;
  readonly exportName: string;
  readonly displayName: string;
  readonly preview: 'container' | 'text';
}

export interface SrijikaLibraryConfig {
  readonly externalComponents: 'auto' | 'registered' | 'restricted';
  readonly allowedImports: readonly string[];
  readonly adapters: readonly SrijikaLibraryAdapter[];
}

/** A bare package or exact subpath, never an alias prefix, URL, glob or filesystem path. */
export function isSrijikaLibrarySpecifier(value: string): boolean {
  if (value.length === 0 || value.length > 256) return false;
  const segments = value.split('/');
  const scoped = value.startsWith('@');
  if (scoped && segments.length < 2) return false;
  return segments.every((segment, index) => {
    const name = scoped && index === 0 ? segment.slice(1) : segment;
    return /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/u.test(name) && name !== 'node_modules';
  });
}

function libraryFields(value: unknown, path: string, names: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`srijika.config.json libraries${path} must be an object.`);
  for (const key of Object.keys(value)) {
    if (!names.includes(key))
      throw new Error(`Unknown srijika.config.json libraries${path}.${key}.`);
  }
  return value as Record<string, unknown>;
}

function libraryEntries(value: unknown, key: string): readonly unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 128)
    throw new Error(`libraries.${key} must be an array of at most 128 entries.`);
  return value;
}

function libraryImport(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    !isSrijikaLibrarySpecifier(value) ||
    /^(?:next|react|react-dom)(?:\/|$)/u.test(value)
  )
    throw new Error(`libraries.${field} requires an exact external package import.`);
  return value;
}

export function parseSrijikaLibraries(value: unknown): SrijikaLibraryConfig {
  const config = libraryFields(value, '', ['externalComponents', 'allowedImports', 'adapters']);
  const mode = config['externalComponents'] === undefined ? 'auto' : config['externalComponents'];
  if (mode !== 'auto' && mode !== 'registered' && mode !== 'restricted')
    throw new Error('libraries.externalComponents must be auto, registered or restricted.');
  const allowedImports = libraryEntries(config['allowedImports'], 'allowedImports').map(
    (entry, i) => libraryImport(entry, `allowedImports[${i}]`),
  );
  if (allowedImports.length && mode !== 'restricted')
    throw new Error('libraries.allowedImports requires restricted mode.');
  if (new Set(allowedImports).size !== allowedImports.length)
    throw new Error('Duplicate libraries.allowedImports entry.');
  const seen = new Set<string>();
  const adapters = libraryEntries(config['adapters'], 'adapters').map(
    (entry, i): SrijikaLibraryAdapter => {
      const path = `adapters[${i}]`;
      const adapter = libraryFields(entry, '.' + path, [
        'moduleSpecifier',
        'exportName',
        'displayName',
        'preview',
      ]);
      const moduleSpecifier = libraryImport(adapter['moduleSpecifier'], path + '.moduleSpecifier');
      if (mode === 'restricted' && !allowedImports.includes(moduleSpecifier))
        throw new Error(`libraries.${path} must also be in allowedImports.`);
      const exportName = adapter['exportName'];
      const displayName = adapter['displayName'];
      const preview = adapter['preview'];
      if (typeof exportName !== 'string' || !/^[a-zA-Z_$][\w$]{0,127}$/u.test(exportName))
        throw new Error(
          `libraries.${path}.exportName must be a JavaScript export name or default.`,
        );
      if (
        typeof displayName !== 'string' ||
        !displayName.trim() ||
        displayName !== displayName.trim() ||
        displayName.length > 80 ||
        /[<>\p{Cc}\p{Cf}]/u.test(displayName)
      )
        throw new Error(`libraries.${path}.displayName must be plain text of 1 to 80 characters.`);
      if (preview !== 'container' && preview !== 'text')
        throw new Error(`libraries.${path}.preview must be container or text.`);
      const key = moduleSpecifier + ':' + exportName;
      if (seen.has(key)) throw new Error('Duplicate libraries adapter for ' + key + '.');
      seen.add(key);
      return Object.freeze({ moduleSpecifier, exportName, displayName, preview });
    },
  );
  return Object.freeze({
    externalComponents: mode,
    allowedImports: Object.freeze(allowedImports),
    adapters: Object.freeze(adapters),
  });
}
