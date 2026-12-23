import { skipGoName } from './go-manifest.js';
import { directory } from './go-packages.js';

export type GoSelection = ReturnType<typeof goSelection>;

// Match package directories, never individual files. A parent visited on the way
// to a package is not itself selected, and similarly named siblings stay outside.
export function goSelection(patterns: readonly string[]) {
  const requests = patterns.map((pattern) => {
    const recursive = pattern.endsWith('/...');
    const dir = recursive ? pattern.slice(0, -4) : pattern === '.' ? '' : pattern;
    const parts = dir.split('/');
    if (
      pattern !== '.' &&
      (parts.length > 32 ||
        /[\\:*?[\]{}\p{Cc}]/u.test(dir) ||
        parts.some((part) => !part || part !== part.trim() || skipGoName(part)))
    )
      throw new Error(
        'Use relative package directories such as cmd/api or features/... in srijika.go.json checkPackages.',
      );
    const includes = (path: string) => dir === path || (recursive && path.startsWith(dir + '/'));
    return { pattern, dir, includes };
  });
  function includes(dir: string) {
    return requests.some((request) => request.includes(dir));
  }
  function visits(dir: string) {
    return !dir || includes(dir) || requests.some((r) => r.dir.startsWith(dir + '/'));
  }
  function assertActive(paths: Iterable<string>) {
    const active = [...new Set(Array.from(paths, directory))];
    for (const request of requests) {
      if (!active.some(request.includes))
        throw new Error(
          'No active Go sources for checkPackages entry ' +
            request.pattern +
            '. Check package paths, selected modules, build tags and test selection.',
        );
    }
  }
  return { patterns, includes, visits, assertActive };
}
