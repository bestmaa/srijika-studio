import { readBackendRules } from './rules.js';
import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BackendDiagnostic } from './model.js';

const file = 'srijika.rust.json';
const path = Type.String({ minLength: 1, maxLength: 1024 });
const schema = Type.Object(
  {
    version: Type.Literal(1),
    cfg: Type.Optional(
      Type.Array(
        Type.String({ pattern: '^[A-Za-z_][a-zA-Z0-9_]*(=[^\\r\\n=]+)?$', maxLength: 256 }),
        { uniqueItems: true, maxItems: 512 },
      ),
    ),
    edges: Type.Optional(
      Type.Array(
        Type.Object(
          {
            file: path,
            line: Type.Integer({ minimum: 1, maximum: 262144 }),
            targets: Type.Array(path, { uniqueItems: true, maxItems: 128 }),
          },
          { additionalProperties: false },
        ),
        { maxItems: 1024 },
      ),
    ),
  },
  { additionalProperties: false },
);

export async function rustOptions(
  fs: SrijikaProjectFileSystem,
  input?: (file: string, source: string) => void,
) {
  const cfg = new Set<string>();
  const edges = new Map<string, string[]>();
  if (await fs.isRegularFile(file)) {
    const { source } = await fs.readText(file, 256 * 1024);
    input?.(file, source);
    const config: unknown = JSON.parse(source);
    if (!Value.Check(schema, config))
      throw new Error('Expected version 1 with optional cfg and edges in ' + file + '.');
    for (const flag of config.cfg ?? []) cfg.add(flag);
    for (const edge of config.edges ?? []) {
      const key = edge.file + ':' + edge.line;
      if (edges.has(key)) throw new Error('Duplicate explicit Rust dependencies at ' + key + '.');
      edges.set(key, edge.targets);
    }
  }
  const used = new Set<string>();
  return {
    rules: await readBackendRules(fs, input),
    cfg,
    targets(key: string) {
      const found = edges.get(key);
      if (found) used.add(key);
      return found;
    },
    stale(): BackendDiagnostic[] {
      return [...edges.keys()]
        .filter((key) => !used.has(key))
        .map((key) => ({
          file,
          line: 1,
          column: 1,
          start: 0,
          end: 0,
          code: 'backend/rust-edge',
          message: 'No uncertain Rust dependency at ' + key + '. Review the explicit edges.',
        }));
    },
  };
}
