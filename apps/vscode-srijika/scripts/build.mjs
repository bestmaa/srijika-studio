import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { browserTypeLibraries } from '../../../scripts/browser-type-libraries.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const outputDirectory = fileURLToPath(new URL('../dist/', import.meta.url));

await mkdir(outputDirectory, { recursive: true });
await build({
  entryPoints: [`${packageRoot}src/extension.ts`],
  outfile: `${outputDirectory}extension.cjs`,
  bundle: true,
  platform: 'node',
  loader: { '.svg': 'text' },
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  define: browserTypeLibraries(),
  sourcemap: true,
  minify: false,
});
