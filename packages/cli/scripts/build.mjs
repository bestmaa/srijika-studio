import { chmod, copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const outputDirectory = fileURLToPath(new URL('../dist/', import.meta.url));
const outputFile = `${outputDirectory}cli.mjs`;

await mkdir(outputDirectory, { recursive: true });
await copyFile(
  new URL('../../developer-engine/src/backend/runtime-bindings.ts', import.meta.url),
  new URL('../dist/backend.d.ts', import.meta.url),
);
await build({
  entryPoints: [`${packageRoot}src/cli.ts`],
  outfile: outputFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: [
    'typescript',
    'hono',
    'hono/*',
    '@hono/node-server',
    'pg',
    '@electric-sql/pglite',
    '@electric-sql/pglite-tools/*',
  ],
  banner: { js: '#!/usr/bin/env node' },
  sourcemap: true,
  minify: false,
});
await chmod(outputFile, 0o755);
