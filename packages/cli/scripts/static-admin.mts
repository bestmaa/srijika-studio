import { build, type BuildOptions, type OutputFile } from 'esbuild';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function bundleAdmin() {
  const source = (file: string) =>
    fileURLToPath(new URL('../src/static-admin/' + file, import.meta.url));
  const options = {
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    bundle: true,
    legalComments: 'none',
    write: false,
    outdir: 'static',
  } satisfies BuildOptions;
  const [shell, panels, legacy] = await Promise.all([
    build({
      ...options,
      entryPoints: [source('main.ts'), source('admin.css')],
      external: ['./team.js', './graph.js'],
    }),
    build({
      ...options,
      entryPoints: [source('team.ts'), source('graph.ts')],
      plugins: [
        {
          name: 'shared-admin-runtime',
          setup(builder) {
            // Use the existing DOM helpers and error classes from the loaded shell.
            builder.onResolve({ filter: /^\.\/(api|dom|icons)\.js$/ }, () => ({
              path: './admin.js',
              external: true,
            }));
          },
        },
      ],
    }),
    build({ ...options, entryPoints: [source('main.ts')] }),
  ]);
  function output(result: { outputFiles: OutputFile[] }, name: string) {
    const asset = result.outputFiles.find((file) => basename(file.path) === name);
    if (!asset?.text) throw new Error('Missing admin bundle ' + name);
    return asset.text;
  }
  return {
    script: output(shell, 'main.js'),
    style: output(shell, 'admin.css'),
    team: output(panels, 'team.js'),
    graph: output(panels, 'graph.js'),
    bundled: output(legacy, 'main.js'),
  };
}
