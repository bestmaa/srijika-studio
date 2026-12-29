import {
  backendScope,
  browserProfile,
  disclosurePolicy,
  incrementalWorkspaceChecks,
  inspectBrowser,
  serviceWorkspaceAt,
  SrijikaProjectFileSystem,
  type MixedApp,
  type WorkspaceTarget,
} from '@srijika/developer-engine';
import { backendLayers, layer, languageLayer, skipped, type Check } from './workspace-checks.js';
import { checkRoot, safeMessage, type mixedWorkspace } from './workspace-mixed.js';
import { languageDiagnostics } from './workspace-language.js';
import { workspacePolicyLayers } from './project-policy-workspace.js';

type Registry = NonNullable<Awaited<ReturnType<typeof mixedWorkspace>>>;
type NestedChecks = (
  root: string,
  id: undefined,
  checker: string | undefined,
  incremental: boolean,
) => Promise<Check[]>;

function selected({ apps, registry }: Registry) {
  const ids = new Set(apps.map((app) => app.id));
  const entries = new Map(registry.apps.map((app) => [app.id, app]));
  for (const id of ids)
    for (const dependency of entries.get(id)!.dependsOn ?? []) ids.add(dependency);
  return ids;
}

async function packageTarget(fs: SrijikaProjectFileSystem): Promise<WorkspaceTarget> {
  const targets: WorkspaceTarget[] = [];
  if (await fs.isRegularFile('go.mod')) targets.push('go');
  if (await fs.isRegularFile('Cargo.toml')) targets.push('rust');
  if (await fs.isRegularFile('pyproject.toml')) targets.push('python');
  if (await fs.isRegularFile('package.json')) targets.push('typescript');
  if (targets.length !== 1)
    throw new Error('Select a package with one language manifest for strict verification.');
  return targets[0]!;
}

export async function mixedStrict(
  mixed: Registry,
  checker: string | undefined,
  incremental: boolean,
  uiMaxLines: number | undefined,
  nested: NestedChecks,
) {
  const { fs, registry } = mixed;
  const selectedIds = selected(mixed);
  const verify = incremental
    ? await incrementalWorkspaceChecks(
        fs.root,
        registry.apps.filter((a) => a.kind === 'react').map((a) => a.root),
      )
    : undefined;
  const policy = await disclosurePolicy(fs.root);
  const results: Check[] = [];
  const policyRoots: MixedApp[] = [];
  let usesChecker = false;

  async function run(app: MixedApp, root: string): Promise<Check[]> {
    const { id, kind } = app;
    if (kind === 'service') {
      const service = await serviceWorkspaceAt(root);
      if (!service) throw new Error('Expected a version 2 service workspace.');
      const python = service.choice?.target === 'python';
      usesChecker ||= python;
      const layers = await nested(root, undefined, python ? checker : undefined, incremental);
      return layers.map((row) => ({ ...row, app: id + '::' + row.app }));
    }
    if (kind === 'api') {
      const scope = await backendScope(root);
      usesChecker ||= scope.target === 'python';
      return backendLayers(
        id,
        root,
        scope.target,
        scope.mode === 'architecture-only',
        checker,
        verify?.(root),
      );
    }
    if (kind === 'react') {
      let files: number | undefined;
      const architecture = await layer(id, 'architecture and visual', async () => {
        const check = await checkRoot(app, root);
        files = check.checkedFiles;
        return check.diagnostics;
      });
      if (files !== undefined) architecture.checkedFiles = files;
      return [architecture, await languageLayer(id, root, verify?.(root), false, uiMaxLines)];
    }
    const child = await SrijikaProjectFileSystem.open(root);
    if (kind === 'browser') {
      const profile = await browserProfile(child);
      const check = await inspectBrowser(
        child,
        { ...profile, checkJs: true },
        { rejectNoCheck: true },
      );
      return [
        {
          app: id,
          layer: 'browser and checkJs',
          checkedFiles: check.checkedFiles,
          status: check.diagnostics.length ? 'failed' : 'passed',
          details: check.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message),
        },
      ];
    }
    const target = await packageTarget(child);
    usesChecker ||= target === 'python';
    const language =
      target === 'typescript'
        ? await languageLayer(id, root, verify?.(root), false)
        : await layer(id, target, () => languageDiagnostics(root, target, checker));
    return [
      skipped(id, 'ownership', 'Shared package without an application ownership profile.'),
      language,
    ];
  }
  for (const app of registry.apps) {
    const root = fs.resolve(app.root);
    const child = await disclosurePolicy(root);
    if (!policy.allowsPath(app.root) || !policy.allowsText(app.id) || !child.allowsText(app.id)) {
      results.push({
        app: '[withheld]',
        layer: 'disclosure',
        status: selectedIds.has(app.id) ? 'failed' : 'skipped',
        details: ['Root withheld by disclosure policy.'],
      });
      continue;
    }
    if (!selectedIds.has(app.id)) {
      results.push(skipped(app.id, 'selection', 'Outside --project-id and declared dependencies.'));
      continue;
    }
    if (app.kind !== 'service') policyRoots.push(app);
    const rows = await run(app, root).catch((error: unknown): Check[] => [
      { app: app.id, layer: 'validation', status: 'failed', details: [safeMessage(error)] },
      skipped(app.id, 'compilers', 'Root validation failed.'),
    ]);
    for (const row of rows) {
      row.details = row.details.map((text) =>
        child.allowsText(text.replaceAll('\\', '/').replace(/[\r\n\t]+/gu, ' '))
          ? text
          : '[withheld]',
      );
      results.push(row);
    }
  }
  if (checker && !usesChecker) throw new Error('--checker requires a selected Python root.');
  return [...results, ...(await workspacePolicyLayers(fs.root, policyRoots))];
}
