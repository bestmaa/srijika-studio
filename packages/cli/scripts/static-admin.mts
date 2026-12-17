import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

export async function bundleAdmin() {
  const result = await build({
    entryPoints: ['main.ts', 'admin.css'].map((file) =>
      fileURLToPath(new URL('../src/static-admin/' + file, import.meta.url)),
    ),
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    bundle: true,
    legalComments: 'none',
    write: false,
    outdir: 'static',
  });
  function output(extension: string) {
    const asset = result.outputFiles.find((f) => f.path.endsWith(extension));
    if (!asset?.text) throw new Error('Missing admin bundle ' + extension);
    return asset.text;
  }
  return { script: output('.js'), style: output('.css') };
}
