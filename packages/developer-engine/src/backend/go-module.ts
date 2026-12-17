import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { BindingPlan } from './binding-plan.js';
import type { GoModuleSource } from './generation-model.js';
import { analyzeGoProject } from './go-analyzer.js';
import { outsideInternal } from './go-packages.js';
import { goManifest } from './go-manifest.js';

export async function inspectGoModule(
  fs: SrijikaProjectFileSystem,
  bindings: BindingPlan,
): Promise<GoModuleSource> {
  if (bindings.target !== 'go' || !bindings.registration)
    throw new Error('Supply named Go bindings.');
  const file = 'go.mod';
  if (!(await fs.isRegularFile(file))) throw new Error('Provide a root go.mod for the Go service.');
  const { source } = await fs.readText(file, 256 * 1024);
  const { module } = goManifest(source, file);
  if (!module || /^srijika\.local\/service(?:\/|$)/u.test(module.path))
    throw new Error('Choose a project module distinct from srijika.local/service.');
  if (outsideInternal('srijika.local/service', module.path))
    throw new Error('The generated Go service cannot import this internal module.');
  const versions = [
    ...source.matchAll(/^[ \t]*go[ \t]+(1\.\d+(?:\.\d+)?)[ \t]*(?:\/\/.*)?\r?$/gmu),
  ];
  if (versions.length > 1) throw new Error('Expected one Go version in go.mod.');
  const version = versions[0]?.[1] ?? '1.22';
  const { workspace, report, syntax } = await analyzeGoProject(fs);
  if (report.diagnostics.length)
    throw new Error(
      report.diagnostics
        .map((d) => d.file + ':' + d.line + ' ' + d.code + ' ' + d.message)
        .join('\n'),
    );
  for (const group of [
    bindings.registration.actions,
    bindings.registration.providers,
    bindings.registration.policies,
  ]) {
    for (const { file, symbol } of Object.values(group)) {
      const tree = syntax.get(file);
      if (
        !tree ||
        tree.name === 'main' ||
        file.endsWith('_test.go') ||
        file.split('/').includes('internal') ||
        workspace.root(file) !== '' ||
        !tree.exports.includes(symbol)
      )
        throw new Error(
          'Expected an active, exported Go binding in the root module: ' +
            file +
            ' (' +
            symbol +
            ').',
        );
    }
  }
  return { path: module.path, goVersion: Number(version.split('.')[1]) < 22 ? '1.22' : version };
}

export function goModule(source: GoModuleSource) {
  const major =
    /\/v([2-9]|[1-9][0-9]+)$/u.exec(source.path)?.[1] ??
    /^gopkg\.in\/.*\.v(\d+)$/u.exec(source.path)?.[1] ??
    '0';
  return [
    'module srijika.local/service',
    '',
    'go ' + source.goVersion,
    '',
    'require ' + source.path + ' v' + major + '.0.0',
    '',
    'replace ' + source.path + ' => ../../../..',
    '',
  ].join('\n');
}
