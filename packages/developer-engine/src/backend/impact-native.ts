import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { digest, sourceAt, type ImpactPart } from './impact.js';
import { locateSource } from './impact-locations.js';
import { goImpact } from './impact-go.js';
import { rustImpact } from './impact-rust.js';
import type { SourceScan } from './impact-source.js';

export async function nativeImpact(
  fs: SrijikaProjectFileSystem,
  prefix: string,
  target: 'go' | 'rust',
  part: ImpactPart,
  hashes: string[],
) {
  const scan: SourceScan = target === 'go' ? await goImpact(fs) : await rustImpact(fs);
  hashes.push(...scan.inputs);
  const declarations = new Set(
    part.nodes.filter((node) => node.kind === 'contract').map((node) => node.id),
  );
  const ids = new Map<string, string>();
  for (const { path, source } of scan.files) {
    const file = prefix + path;
    if (declarations.has('file/' + file)) {
      ids.set(path, 'file/' + file);
      continue;
    }
    const id = 'file/source/' + digest(path).slice(0, 24);
    ids.set(path, id);
    const test = /(?:^|\/)(?:test|tests)\/|_test\.(?:go|rs)$/u.test(path);
    const kind = test ? 'test' : path.startsWith('src/shared/') ? 'shared' : 'logic';
    part.nodes.push({
      id,
      kind,
      label: posix.basename(file),
      location: { ...sourceAt(file), start: 0, end: source.length },
      ...(prefix && { app: 'api' }),
    });
    hashes.push(file + ':' + digest(source));
  }
  let count = 0;
  for (const { path, source, imports, tests } of scan.files) {
    const from = ids.get(path)!;
    const at = locateSource(prefix + path, source);
    for (const item of imports) {
      if (++count > 65536) throw new Error('Too many native graph references.');
      const location = at(item.line, item.column);
      const resolved = item.path && ids.get(item.path);
      const to = resolved || 'uncertain/' + from + '/' + item.line + '-' + item.column;
      if (!resolved)
        part.nodes.push({ id: to, kind: 'uncertain', label: 'Unresolved reference', location });
      part.edges.push({ from, to, reason: item.reason, location });
    }
    for (const [i, test] of (tests ?? []).entries()) {
      if (++count > 65536) throw new Error('Too many native graph references.');
      const location = at(test.line, test.column);
      const id = 'test/' + from + '/' + digest(test.name).slice(0, 16) + '-' + i;
      part.nodes.push({ id, kind: 'test', label: test.name, location });
      part.edges.push({ from: id, to: from, reason: 'Test in this source', location });
    }
  }
}
