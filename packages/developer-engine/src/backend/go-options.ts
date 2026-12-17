import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { goArchitectures, goOperatingSystems } from './go-build.js';
import type { GoOptions } from './go-syntax.js';

const file = 'srijika.go.json';
const schema = Type.Object(
  {
    version: Type.Literal(1),
    os: Type.Optional(Type.String()),
    arch: Type.Optional(Type.String()),
    tests: Type.Optional(Type.Boolean()),
    tags: Type.Optional(
      Type.Array(Type.String({ pattern: '^[A-Za-z0-9_.]+$', maxLength: 128 }), {
        uniqueItems: true,
        maxItems: 512,
      }),
    ),
  },
  { additionalProperties: false },
);

export async function goOptions(fs: SrijikaProjectFileSystem): Promise<GoOptions> {
  const config: unknown = (await fs.isRegularFile(file))
    ? JSON.parse((await fs.readText(file, 128 * 1024)).source)
    : { version: 1 };
  if (!Value.Check(schema, config))
    throw new Error('Expected version 1 with optional os, arch, tags and tests in ' + file + '.');
  const { os = 'linux', arch = 'amd64', tags = [], tests = true } = config;
  if (!goOperatingSystems.has(os) || !goArchitectures.has(arch))
    throw new Error('Unknown Go operating system or architecture in ' + file + '.');
  return { os, arch, tags, tests };
}
