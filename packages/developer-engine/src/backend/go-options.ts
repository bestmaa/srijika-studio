import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { goArchitectures, goOperatingSystems } from './go-build.js';
import { goSelection, type GoSelection } from './go-selection.js';
import type { GoOptions } from './go-syntax.js';
import type { GoManifestObserver } from './go-workspace.js';

const file = 'srijika.go.json';
const schema = Type.Object(
  {
    version: Type.Literal(1),
    os: Type.Optional(Type.String()),
    arch: Type.Optional(Type.String()),
    tests: Type.Optional(Type.Boolean()),
    checkPackages: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 1024 }), {
        uniqueItems: true,
        minItems: 1,
        maxItems: 128,
      }),
    ),
    tags: Type.Optional(
      Type.Array(Type.String({ pattern: '^[A-Za-z0-9_.]+$', maxLength: 128 }), {
        uniqueItems: true,
        maxItems: 512,
      }),
    ),
  },
  { additionalProperties: false },
);

export async function goOptions(
  fs: SrijikaProjectFileSystem,
  observe?: GoManifestObserver,
): Promise<GoOptions & { selection?: GoSelection }> {
  let config: unknown = { version: 1 };
  if (await fs.isRegularFile(file)) {
    const { source } = await fs.readText(file, 128 * 1024);
    observe?.(file, source);
    config = JSON.parse(source);
  }
  if (!Value.Check(schema, config))
    throw new Error(
      'Expected version 1 with optional os, arch, tags, tests and checkPackages in ' + file + '.',
    );
  const { os = 'linux', arch = 'amd64', tags = [], tests = true } = config;
  if (!goOperatingSystems.has(os) || !goArchitectures.has(arch))
    throw new Error('Unknown Go operating system or architecture in ' + file + '.');
  return {
    os,
    arch,
    tags,
    tests,
    ...(config.checkPackages && { selection: goSelection(config.checkPackages) }),
  };
}
