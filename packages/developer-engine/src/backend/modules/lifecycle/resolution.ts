import { posix, win32 } from 'node:path';
import { SrijikaProjectFileSystem } from '../../../project-filesystem.js';
import { readTypeScriptOptions, typeScriptResolver } from '../../typescript-resolution.js';

// Reuse the project resolver with a bounded in-memory list. Never follow external configs or run loaders.
export async function localResolver(fs: SrijikaProjectFileSystem, paths: Set<string>) {
  const resolvers = new Map<string, ReturnType<typeof typeScriptResolver>>();
  for (const path of paths) {
    if (!/(^|\/)(ts|js)config\.json$/iu.test(path)) continue;
    const root = posix.dirname(path);
    if (resolvers.has(root))
      throw new Error('Review overlapping project configurations in ' + root + '.');
    const project = await SrijikaProjectFileSystem.open(fs.resolve(root));
    const options = await readTypeScriptOptions(project, 'architecture');
    const mappings = [options.baseUrl ?? '.', ...Object.values(options.paths ?? {}).flat()];
    if (
      mappings.some(
        (value) =>
          posix.isAbsolute(value) || win32.isAbsolute(value) || /^(?:[a-z]:|file:)/iu.test(value),
      )
    )
      throw new Error('Review absolute module mappings in ' + path + ' before removal.');
    resolvers.set(
      root,
      typeScriptResolver({ ...options, baseUrl: posix.join(root, options.baseUrl ?? '.') }),
    );
  }
  const fallback = typeScriptResolver({});
  return (file: string) => {
    let dir = posix.dirname(file);
    while (dir !== '.' && !resolvers.has(dir)) dir = posix.dirname(dir);
    const resolve = resolvers.get(dir) ?? fallback;
    return (value: string) => {
      const result = resolve(file, value, paths);
      if (result.kind === 'external') return [];
      if (result.kind === 'local') return [result.path];
      return result.candidates;
    };
  };
}
