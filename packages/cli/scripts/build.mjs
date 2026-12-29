import manifest from '../package.json' with { type: 'json' };
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import ts from 'typescript';
import { bundleAdmin } from './static-admin.mts';
import { workspaceAssets } from './workspace-assets.mts';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const outputDirectory = fileURLToPath(new URL('../dist/', import.meta.url));
const outputFile = `${outputDirectory}cli.mjs`;

await mkdir(outputDirectory, { recursive: true });
await Promise.all(
  ['typescript', 'go', 'rust', 'python'].map(async (target) => {
    const data = await workspaceAssets(target);
    await writeFile(outputDirectory + 'starter-' + target + '.json', JSON.stringify(data) + '\n');
  }),
);
await copyFile(
  new URL('../../developer-engine/src/backend/runtime-bindings.ts', import.meta.url),
  new URL('../dist/backend.d.ts', import.meta.url),
);
await build({
  entryPoints: [`${packageRoot}src/cli.ts`],
  outfile: outputDirectory + 'cli-main.mjs',
  define: { __SRIJIKA_PACKAGED__: 'true', __SRIJIKA_ADMIN__: JSON.stringify(await bundleAdmin()) },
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
await build({
  entryPoints: [packageRoot + 'src/launcher.ts'],
  outfile: outputFile,
  define: { __SRIJIKA_VERSION__: JSON.stringify(manifest.version) },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: '#!/usr/bin/env node' },
  sourcemap: true,
});
await chmod(outputFile, 0o755);

async function buildEntry(name, typesOnly = false, folder = 'backend/') {
  const adapter = fileURLToPath(
    new URL(`../../developer-engine/src/${folder}${name}.ts`, import.meta.url),
  );
  const declaration = ts.transpileDeclaration(await readFile(adapter, 'utf8'), {
    fileName: adapter,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 },
  });
  if (declaration.diagnostics?.length)
    throw new Error(
      declaration.diagnostics
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
        .join('\n'),
    );
  await writeFile(
    outputDirectory + name + '.d.ts',
    declaration.outputText.replaceAll('./runtime-bindings.js', './backend.js'),
  );
  if (typesOnly) return;
  await build({
    entryPoints: [adapter],
    outfile: outputDirectory + name + '.mjs',
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['typescript', 'pg', '@electric-sql/pglite', '@electric-sql/pglite-tools/*'],
  });
}
await Promise.all([
  buildEntry('usage', false, ''),
  buildEntry('extension', false, ''),
  buildEntry('language-contract', true, ''),
  buildEntry('language-analysis', false, ''),
  buildEntry('extension-providers', false, ''),
  buildEntry('extension-view', false, ''),
  buildEntry('extension-view-host', false, ''),
  buildEntry('extension-registry', false, ''),
  buildEntry('extension-test', false, ''),
  buildEntry('extension-runtime', false, ''),
  buildEntry('adapter'),
  buildEntry('cache'),
  buildEntry('data'),
  buildEntry('queue'),
  buildEntry('adapter-test'),
  buildEntry('adapter-probes', true),
]);
