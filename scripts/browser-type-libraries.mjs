import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';

// Self-contained builds have no TypeScript package next to their executable.
export function browserTypeLibraries() {
  const root = dirname(ts.getDefaultLibFilePath({}));
  const names = new Set(['es2022', 'dom', 'dom.iterable']);
  const entries = [];
  for (const name of names) {
    const file = 'lib.' + name + '.d.ts';
    const source = readFileSync(join(root, file), 'utf8');
    for (const ref of ts.preProcessFile(source, false).libReferenceDirectives)
      names.add(ref.fileName);
    entries.push([file, source]);
  }
  const payload = gzipSync(JSON.stringify(Object.fromEntries(entries))).toString('base64');
  return { SRIJIKA_BROWSER_TYPES: JSON.stringify(payload) };
}
