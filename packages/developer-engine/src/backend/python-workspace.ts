import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type SrijikaProjectFileSystem,
} from '../project-filesystem.js';
import type { BackendSource } from './analyzer.js';
import type { BackendDiagnostic } from './model.js';

const excluded = new Set([
  ...SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  '.venv',
  'venv',
  '.tox',
  '.nox',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '__pypackages__',
  'site-packages',
]);

export async function pythonSources(
  fs: SrijikaProjectFileSystem,
  allowEmpty = false,
): Promise<BackendSource[]> {
  const files = await fs.walkFiles([''], {
    maximumFiles: 2048,
    ignoredDirectoryNames: excluded,
    allowIgnoredDirectorySymlinks: true,
    acceptFile: (name) => name.endsWith('.py'),
  });
  if (!files.length && !allowEmpty)
    throw new Error('No Python sources. Select a project with .py files.');
  const inputs: BackendSource[] = [];
  let total = 0;
  for (const { relativePath: path } of files) {
    if (/[:\\\r\n]/u.test(path)) throw new Error('Unsupported Python source path.');
    const { size, source } = await fs.readText(path, 256 * 1024);
    total += size;
    if (total > 16 * 1024 * 1024) throw new Error('Python sources exceed the 16 MiB scan limit.');
    inputs.push({ path, source });
  }
  return inputs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const config = 'srijika.python.json';
const path = Type.String({ minLength: 1, maxLength: 1024 });
const edge = Type.Object(
  {
    file: path,
    line: Type.Integer({ minimum: 1, maximum: 262144 }),
    targets: Type.Array(path, { uniqueItems: true, maxItems: 128 }),
  },
  { additionalProperties: false },
);
const schema = Type.Object(
  {
    version: Type.Literal(1),
    edges: Type.Optional(Type.Array(edge, { maxItems: 1024 })),
  },
  { additionalProperties: false },
);

export async function pythonEdges(
  fs: SrijikaProjectFileSystem,
  input?: (file: string, source: string) => void,
) {
  const edges = new Map<string, string[]>();
  if (await fs.isRegularFile(config)) {
    const { source } = await fs.readText(config, 256 * 1024);
    input?.(config, source);
    const data: unknown = JSON.parse(source);
    if (!Value.Check(schema, data))
      throw new Error('Expected version 1 with optional edges in ' + config + '.');
    for (const item of data.edges ?? []) {
      const key = item.file + ':' + item.line;
      if (edges.has(key)) throw new Error('Duplicate Python dependency in ' + config + '.');
      edges.set(key, item.targets);
    }
  }
  return {
    take(file: string, line: number) {
      const key = file + ':' + line;
      const targets = edges.get(key);
      edges.delete(key);
      return targets;
    },
    stale(): BackendDiagnostic[] {
      return [...edges.keys()].map((key) => ({
        file: config,
        start: 0,
        end: 0,
        line: 1,
        column: 1,
        code: 'backend/python-edge',
        message: 'No uncertain Python import at ' + key + '. Review the explicit edges.',
      }));
    },
  };
}
