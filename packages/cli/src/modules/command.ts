import {
  applyModuleActivation,
  applyModuleDeparture,
  backendTarget,
  inspectInstalledModules,
  inspectPublisherPackage,
  inspectModuleImpact,
  isModule,
  parsePortableModule,
  planFeatureExport,
  packFeature,
  planArchiveInstall,
  applyArchiveInstall,
  exportFeature,
  planModuleActivation,
  planModuleDeparture,
  planPortableModules,
  SrijikaProjectFileSystem,
} from '@srijika/developer-engine';
import {
  assertKnownOptions,
  booleanOption,
  parseSrijikaArguments,
  stringOption,
  type ParsedArguments,
} from '../arguments.js';
import { networkHelp, runModuleNetwork } from './network.js';
import { runModuleRecovery, runModuleUpgrade, upgradeHelp } from './upgrade.js';
import { runFeatures } from '../features.js';

export const moduleHelp = `  srijika module review <file.sjm> --release <evidence.json> [--project <dir>] [--json]
  srijika module validate <manifest.json> [--project <dir>] [--json]
  srijika module plan <catalog.json> --target typescript|go|rust|python [--bindings <names>] [--project <dir>] [--json]
  srijika module extract <feature-root> [--project <dir>] [--plan-id <id>] [--json]
  srijika module pack <feature-root> --release <file.json> --out <file.sjm> --plan-id <id> [--project <dir>] [--json]
  srijika module install <file.sjm> [--sha256 <digest>] [--bindings <names>] [--dry-run | --plan-id <id>] [--project <dir>] [--json]
  srijika module status [--project <dir>] [--app api] [--json]
  srijika module install <name> [--project <dir>] [--app api] [--ui <app>] [--dry-run | --plan-id <id>] [--json]
  srijika module impact remove|eject <name> [--project <dir>] [--app api] [--json]
  srijika module enable|disable|remove|eject <name> [--project <dir>] [--app api] [--dry-run | --plan-id <id>] [--json]${upgradeHelp}${networkHelp}`;

async function readInput(root: string, path: string | undefined): Promise<unknown> {
  if (!path?.endsWith('.json') || /^[\\/]|:/.test(path) || path.split(/[\\/]/).includes('..'))
    throw new Error('Choose one project-relative JSON file.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const { source } = await fs.readText(path, 1024 * 1024);
  try {
    return JSON.parse(source) as unknown;
  } catch {
    throw new Error('Expected valid JSON in the selected module file.');
  }
}

function catalog(input: unknown) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !['manifests', 'roots'].includes(key)) ||
    !('manifests' in input) ||
    !Array.isArray(input.manifests) ||
    !('roots' in input) ||
    !Array.isArray(input.roots) ||
    !input.roots.every((root: unknown) => typeof root === 'string')
  )
    throw new Error('Expected a catalog with manifests and root names.');
  if (input.manifests.length > 512) throw new Error('Supply at most 512 module manifests.');
  return {
    manifests: (input.manifests as unknown[]).map(parsePortableModule),
    roots: input.roots,
  };
}

async function run(parsed: ParsedArguments) {
  const [action, name, third, ...extra] = parsed.positionals;
  const json = booleanOption(parsed, 'json');
  const print = (value: unknown) => console.log(JSON.stringify(value, null, json ? 0 : 2));
  if (booleanOption(parsed, 'help') || action === 'help') {
    if (json) print({ commands: moduleHelp.split('\n').map((line) => line.trim()) });
    else console.log(moduleHelp);
    return 0;
  }
  if (action && ['registry', 'connect', 'device', 'disconnect', 'process'].includes(action))
    return runModuleNetwork(parsed);
  if (extra.length || (third !== undefined && action !== 'impact'))
    throw new Error('Unexpected module arguments. Run srijika module --help.');
  const root = stringOption(parsed, 'project') ?? process.cwd();
  if (!root) throw new Error('Choose a --project directory.');
  const common = ['project', 'json'];
  if (action === 'review') {
    assertKnownOptions(parsed, [...common, 'release']);
    if (!name) throw new Error('Choose one project-relative .sjm archive.');
    const report = await inspectPublisherPackage(
      root,
      name,
      await readInput(root, stringOption(parsed, 'release')),
    );
    print(report);
    return report.ok ? 0 : 1;
  }
  if (action === 'upgrade') return runModuleUpgrade(root, name, parsed);
  if (action === 'recover') return runModuleRecovery(root, name, parsed);
  if (action === 'extract') {
    assertKnownOptions(parsed, [...common, 'plan-id']);
    if (!name) throw new Error('Choose a project-relative feature root.');
    const id = stringOption(parsed, 'plan-id');
    const selection =
      id === undefined
        ? await planFeatureExport(root, name)
        : (await exportFeature(root, name, id)).selection;
    print({ ...selection, reviewed: id !== undefined });
    return selection.blockers.length ? 1 : 0;
  }
  if (action === 'pack') {
    assertKnownOptions(parsed, [...common, 'release', 'out', 'plan-id']);
    const metadata = stringOption(parsed, 'release'),
      output = stringOption(parsed, 'out'),
      id = stringOption(parsed, 'plan-id');
    if (!name || !metadata || !output || !id)
      throw new Error('Choose a feature, --release, --out and reviewed --plan-id.');
    print(await packFeature(root, name, id, metadata, output));
    return 0;
  }
  if (action === 'install' && name?.endsWith('.sjm')) {
    assertKnownOptions(parsed, [...common, 'sha256', 'bindings', 'dry-run', 'plan-id']);
    const id = stringOption(parsed, 'plan-id');
    if (id !== undefined && booleanOption(parsed, 'dry-run'))
      throw new Error('Choose either --dry-run or --plan-id.');
    const sha256 = stringOption(parsed, 'sha256'),
      bindings = stringOption(parsed, 'bindings')
        ?.split(',')
        .map((b) => b.trim());
    const options = { ...(sha256 !== undefined && { sha256 }), ...(bindings && { bindings }) };
    const plan =
      id === undefined
        ? await planArchiveInstall(root, name, options)
        : await applyArchiveInstall(root, name, id, options);
    print({ ...plan, applied: id !== undefined });
    return plan.blockers.length ? 1 : 0;
  }
  if (action === 'validate') {
    assertKnownOptions(parsed, common);
    print({ ok: true, manifest: parsePortableModule(await readInput(root, name)) });
    return 0;
  }
  if (action === 'plan') {
    assertKnownOptions(parsed, [...common, 'target', 'bindings']);
    const language = stringOption(parsed, 'target');
    if (!language) throw new Error('Choose a --target for the module plan.');
    const target = backendTarget(language);
    const bindings = stringOption(parsed, 'bindings')
      ?.split(',')
      .map((key) => key.trim());
    const { manifests, roots } = catalog(await readInput(root, name));
    const result = planPortableModules(manifests, roots, target, bindings);
    print(result);
    return result.ok ? 0 : 1;
  }
  const app = stringOption(parsed, 'app');
  const options = app === undefined ? {} : { app };
  const project = [...common, 'app'];
  if (action === 'status') {
    assertKnownOptions(parsed, project);
    if (name !== undefined) throw new Error('Use module status without a module name.');
    print(await inspectInstalledModules(root, options));
    return 0;
  }
  if (action === 'impact') {
    assertKnownOptions(parsed, project);
    if ((name !== 'remove' && name !== 'eject') || !isModule(third))
      throw new Error('Use module impact remove|eject <name>.');
    const report = await inspectModuleImpact(root, third, name, options);
    print(report);
    return report.blockers.length ? 1 : 0;
  }
  if (!isModule(name)) throw new Error('Choose one bundled module. Run srijika add --list.');
  const changes = [...project, 'dry-run', 'plan-id'];
  assertKnownOptions(parsed, action === 'install' ? [...changes, 'ui'] : changes);
  const id = stringOption(parsed, 'plan-id');
  if (booleanOption(parsed, 'dry-run') && id !== undefined)
    throw new Error('Choose either --dry-run or --plan-id.');
  if (action === 'install') return runFeatures({ ...parsed, positionals: [name] });
  let plan;
  if (action === 'enable' || action === 'disable')
    plan =
      id === undefined
        ? await planModuleActivation(root, name, action, options)
        : await applyModuleActivation(root, name, action, id, options);
  else if (action === 'remove' || action === 'eject')
    plan =
      id === undefined
        ? await planModuleDeparture(root, name, action, options)
        : await applyModuleDeparture(root, name, action, id, options);
  else throw new Error('Unknown module command. Run srijika module --help.');
  print({ ...plan, applied: id !== undefined });
  return 0;
}

export async function runModuleCommand(args: readonly string[]) {
  try {
    return await run(parseSrijikaArguments(args, 'module'));
  } catch (error) {
    if (!args.some((arg) => arg === '--json' || arg.startsWith('--json='))) throw error;
    const message = error instanceof Error ? error.message : 'Module command failed.';
    console.log(JSON.stringify({ ok: false, error: message }));
    return 1;
  }
}
